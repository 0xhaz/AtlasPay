import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { sessionSchema } from '../packages/contracts/core.ts';
import { reviewResponseSchema } from '../packages/contracts/review.ts';
import { simulationDetailSchema } from '../packages/contracts/simulation.ts';
import {
  assistantRunSchema,
  assistantStateSchema,
  preferenceRequests,
  preferencesSchema,
} from '../packages/contracts/assistant.ts';
import { merchantQr } from '../packages/fixtures/qr.ts';

// Explicit metered acceptance: three bounded workflows, never background retries.
const origin = process.env.WEB_ORIGIN || 'http://localhost:3100';
const target = new URL(process.env.AI_SMOKE_API_URL || `${origin}/api`);
if (
  target.protocol !== 'http:' ||
  !['localhost', '127.0.0.1'].includes(target.hostname) ||
  target.username ||
  target.password ||
  target.search ||
  target.hash
)
  throw new Error('Live acceptance supports loopback HTTP only.');
const base = target.href.replace(/\/$/, '');
const ready = await fetch(`${base}/health/ready`, { signal: AbortSignal.timeout(10000) });
assert.ok(
  ready.ok && (await ready.json()).ai === 'configured',
  'Configure the backend Anthropic key and restart the API.',
);
const evidenceFile = new URL('../.local/ai-workflows-evidence.json', import.meta.url);
const receipts: { workflow: string; [key: string]: unknown }[] = process.argv.includes('--resume')
  ? JSON.parse(await readFile(evidenceFile, 'utf8')).receipts
  : [];
async function saveEvidence() {
  await mkdir(new URL('../.local/', import.meta.url), { recursive: true });
  await writeFile(
    evidenceFile,
    JSON.stringify({ recordedAt: new Date().toISOString(), receipts }, null, 2) + '\n',
  );
}
for (const workflow of [
  'payment-assistance',
  'recovery-assistance',
  'preference-proposal',
] as const) {
  if (receipts.some((r) => r.workflow === workflow)) {
    console.log(`${workflow}: preserved previous verified receipt (--resume).`);
    continue;
  }
  const entry = await fetch(`${base}/v1/demo/sessions`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(entry.status, 201, 'Demo session entry failed');
  const session = sessionSchema.parse(await entry.json()),
    cookie = entry.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie, 'Demo cookie missing');
  const headers = {
    Origin: origin,
    Cookie: cookie,
    'Content-Type': 'application/json',
    'X-CSRF-Token': session.csrfToken,
  };
  async function read(path: string) {
    const response = await fetch(`${base}${path}`, {
      headers: { Cookie: cookie! },
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, 200, `Read failed: ${path}`);
    return response.json();
  }
  async function post(path: string, body: Record<string, unknown>) {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        generation: session.generation,
        key: `ai_smoke_${workflow}_${randomUUID()}`,
        ...body,
      }),
      signal: AbortSignal.timeout(60000),
    });
    assert.equal(response.status, 200, `Request failed: ${path}`);
    return response.json();
  }
  try {
    let reviewRef: string | null = null,
      paymentRef: string | null = null;
    if (workflow !== 'preference-proposal') {
      const { review } = reviewResponseSchema.parse(await post('/v1/reviews', { qr: merchantQr }));
      assert.ok(review);
      reviewRef = review.id;
      if (workflow === 'recovery-assistance') {
        const selected = review.quotes[0];
        await post('/v1/reviews/confirm', {
          reviewRef,
          intentVersion: review.intent!.version,
          quoteRef: selected.id,
          routeDigest: selected.routeDigest,
          nonce: review.nonce,
          confirmSimulation: true,
        });
        const started = simulationDetailSchema.parse(
          await post('/v1/simulations/scenarios', { reviewRef, scenarioId: 'S06' }),
        );
        paymentRef = started.run.id;
        let completed = false;
        const deadline = Date.now() + 20000;
        while (Date.now() < deadline) {
          const detail = simulationDetailSchema.parse(await read(`/v1/simulations/${paymentRef}`));
          if (detail.run.state === 'FINISHED') {
            assert.equal(detail.run.outcome, 'RECOVERY_REQUIRED');
            assert.equal(detail.recovery?.fundsLocation, 'CONVERTED_HELD');
            completed = true;
            break;
          }
          await delay(300);
        }
        assert.ok(completed, 'The independent simulator worker did not finish S06');
        reviewRef = null;
      }
    }
    const balancesBefore = await read('/v1/balances');
    const before = assistantStateSchema.parse(await read('/v1/assistant'));
    const run = assistantRunSchema.parse(
      await post('/v1/assistant/runs', {
        workflow: workflow === 'preference-proposal' ? 'readiness' : workflow,
        reviewRef,
        paymentRef,
        preferenceText: workflow === 'preference-proposal' ? preferenceRequests.PRIVACY : null,
      }),
    );
    assert.equal(
      run.status,
      'SUCCEEDED',
      `Live ${workflow} did not pass: ${run.errorCode ?? run.status}`,
    );
    assert.equal(run.origin, 'anthropic_live');
    assert.ok(run.report && run.receipt.toolCalls >= 2 && run.receipt.responseIds.length >= 2);
    assert.deepEqual(
      (await read('/v1/balances')).balances,
      balancesBefore.balances,
      'The AI workflow changed financial balances',
    );
    const state = assistantStateSchema.parse(await read('/v1/assistant'));
    assert.equal(state.runs[0].id, run.id, 'The saved model report did not restore');
    let proposalApplied = false;
    if (workflow === 'preference-proposal') {
      assert.ok(run.proposal);
      assert.equal(run.proposal.state, 'PREPARED');
      assert.equal(run.proposal.authority, 'GUIDANCE_ONLY');
      assert.deepEqual(state.preferences, before.preferences, 'The model applied its own proposal');
      const body = {
        key: randomUUID(),
        proposalRef: run.proposal.id,
        expectedVersion: before.preferences.version,
        confirm: true,
      };
      const applied = preferencesSchema.parse(await post('/v1/preferences/apply', body));
      assert.equal(applied.values.routePriority, 'MINIMUM_DISCLOSURE');
      assert.equal(applied.version, before.preferences.version + 1);
      assert.deepEqual(
        await post('/v1/preferences/apply', body),
        applied,
        'Owner apply replay was not idempotent',
      );
      assert.deepEqual((await read('/v1/balances')).balances, balancesBefore.balances);
      proposalApplied = true;
    }
    receipts.push({
      workflow,
      verifiedAt: new Date().toISOString(),
      environment: run.environment,
      origin: run.origin,
      modelId: run.modelId,
      promptVersion: run.promptVersion,
      runId: run.id,
      receipt: run.receipt,
      proposalApplied,
      financialAuthority: false,
      t3: 'not_configured',
    });
    await saveEvidence();
    console.log(
      `${workflow}: validated Claude report; ${run.receipt.toolCalls} tools, ${run.receipt.rounds} rounds.`,
    );
  } finally {
    const cleanup = await fetch(`${base}/v1/demo/session`, {
      method: 'DELETE',
      headers: { Origin: origin, Cookie: cookie, 'X-CSRF-Token': session.csrfToken },
      signal: AbortSignal.timeout(10000),
    });
    assert.ok(cleanup.ok, 'Smoke-owned persona cleanup failed');
  }
}
await saveEvidence();
console.log(
  'Live payment, recovery and owner-applied preference acceptance passed. Sanitized receipts saved locally.',
);
