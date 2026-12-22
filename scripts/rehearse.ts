import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { sessionSchema } from '../packages/contracts/core.ts';
import { reviewResponseSchema } from '../packages/contracts/review.ts';
import { simulationDetailSchema } from '../packages/contracts/simulation.ts';
import { merchantQr, personalQr } from '../packages/fixtures/qr.ts';
const origin = process.env.WEB_ORIGIN || 'http://localhost:3100';
const url = new URL(origin);
const hosted = process.argv.includes('--hosted');
if (
  (hosted
    ? url.protocol !== 'https:' || !process.env.DEMO_ACCESS_CODE
    : url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname)) ||
  url.username ||
  url.password ||
  url.pathname !== '/' ||
  url.search ||
  url.hash
)
  throw new Error(
    'Use a loopback HTTP origin, or an exact HTTPS WEB_ORIGIN with --hosted and DEMO_ACCESS_CODE.',
  );
const base = `${url.origin}/api`;
const expected = {
  S01: 'PAID',
  S02: 'BLOCKED_NO_DEBIT',
  S03: 'DENIED_NO_DEBIT',
  S04: 'EXPIRED_REVIEW_REQUIRED',
  S05: 'STATUS_UNKNOWN',
  S06: 'RECOVERY_REQUIRED',
} as const;
const receipts: object[] = [];
await mkdir(new URL('../.local/', import.meta.url), { recursive: true });
const progressFile = new URL('../.local/rehearsal-progress.json', import.meta.url);
async function checkpoint(pendingPersona: object | null) {
  await writeFile(
    progressFile,
    JSON.stringify({ updatedAt: new Date().toISOString(), pendingPersona, receipts }, null, 2) +
      '\n',
    { mode: 0o600 },
  );
}
for (const scenarioId of Object.keys(expected) as (keyof typeof expected)[]) {
  const entry = await fetch(`${base}/v1/demo/sessions`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(hosted ? { accessCode: process.env.DEMO_ACCESS_CODE } : {}),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(entry.status, 201);
  const session = sessionSchema.parse(await entry.json()),
    cookie = entry.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  const headers = {
    Origin: origin,
    Cookie: cookie,
    'Content-Type': 'application/json',
    'X-CSRF-Token': session.csrfToken,
  };
  async function get(path: string) {
    const res = await fetch(`${base}${path}`, {
      headers: { Cookie: cookie! },
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(res.status, 200, `Read failed: ${path}`);
    return res.json();
  }
  async function post(path: string, body: Record<string, unknown>) {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ generation: session.generation, key: randomUUID(), ...body }),
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(res.status, 200, `Write failed: ${path}`);
    return res.json();
  }
  let scenarioFailure: unknown;
  let cleanupFailure: Error | undefined;
  try {
    await checkpoint({ sessionId: session.id, generation: session.generation, scenarioId });
    const before = await get('/v1/balances');
    const { review } = reviewResponseSchema.parse(
      await post('/v1/reviews', { qr: scenarioId === 'S02' ? personalQr : merchantQr }),
    );
    assert.ok(review);
    if (scenarioId !== 'S02') {
      const quote = review.quotes[0];
      await post('/v1/reviews/confirm', {
        reviewRef: review.id,
        intentVersion: review.intent!.version,
        quoteRef: quote.id,
        routeDigest: quote.routeDigest,
        nonce: review.nonce,
        confirmSimulation: true,
      });
    }
    assert.deepEqual((await get('/v1/balances')).balances, before.balances, 'Review moved funds');
    const start = { key: randomUUID(), reviewRef: review.id, scenarioId };
    const first = simulationDetailSchema.parse(await post('/v1/simulations/scenarios', start));
    const replay = simulationDetailSchema.parse(await post('/v1/simulations/scenarios', start));
    assert.equal(first.run.id, replay.run.id);
    let result = first;
    const deadline = Date.now() + 20000;
    while (result.run.state !== 'FINISHED' && Date.now() < deadline) {
      await delay(200);
      result = simulationDetailSchema.parse(await get(`/v1/simulations/${first.run.id}`));
    }
    assert.equal(result.run.outcome, expected[scenarioId]);
    const saved = simulationDetailSchema.parse(await get(`/v1/simulations/${first.run.id}`));
    assert.deepEqual(saved, result, 'Saved simulation did not restore');
    const after = await get('/v1/balances');
    if (['S02', 'S03', 'S04'].includes(scenarioId))
      assert.deepEqual(after.balances, before.balances, 'Blocked case debited funds');
    if (scenarioId === 'S05') {
      assert.equal(saved.recovery?.fundsLocation, 'SOURCE');
      const wallet = after.balances.find(
        (balance: { accountRef: string }) => balance.accountRef === 'source_wallet',
      );
      assert.equal(wallet.reserved.atomic, '69000000');
      assert.equal(wallet.available.atomic, '381000000');
    }
    if (scenarioId === 'S06') assert.equal(saved.recovery?.fundsLocation, 'CONVERTED_HELD');
    if (scenarioId === 'S01')
      assert.equal(saved.receipt?.provenance, 'ATLASPAY_SIMULATOR_NO_LIVE_FUNDS');
    receipts.push({
      scenarioId,
      runId: saved.run.id,
      outcome: saved.run.outcome,
      policy: saved.run.policy,
      environment: saved.environment,
      fundsLocation: saved.recovery?.fundsLocation ?? null,
      receiptProvenance: saved.receipt?.provenance ?? null,
      duplicateStartSameRun: true,
      savedStateRestored: true,
    });
    console.log(`${scenarioId}: ${saved.run.outcome}; persisted and replay-safe.`);
  } catch (error) {
    scenarioFailure = error;
  } finally {
    // Cleanup alone may retry across a local watch restart. Financial starts and
    // provider calls are never automatically replayed.
    let cleaned = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(`${base}/v1/demo/session`, {
        method: 'DELETE',
        headers: { Origin: origin, Cookie: cookie, 'X-CSRF-Token': session.csrfToken },
        signal: AbortSignal.timeout(10000),
      }).catch(() => null);
      if (res?.ok) {
        cleaned = true;
        break;
      }
      if (res && res.status < 500) break;
      await delay(500);
    }
    if (!cleaned)
      cleanupFailure = new Error(
        'Rehearsal-owned session cleanup failed; its ID is retained in .local/rehearsal-progress.json.',
      );
    else await checkpoint(null);
  }
  if (scenarioFailure || cleanupFailure)
    throw new AggregateError(
      [scenarioFailure, cleanupFailure].filter(Boolean),
      'Rehearsal did not complete cleanly',
    );
}
await mkdir(new URL('../.local/', import.meta.url), { recursive: true });
await writeFile(
  new URL('../.local/rehearsal-evidence.json', import.meta.url),
  JSON.stringify(
    {
      verifiedAt: new Date().toISOString(),
      transport: hosted ? 'hosted-web-gateway-http' : 'web-proxy-http',
      origin,
      worker: 'independent-process',
      browserVerified: false,
      physicalDeviceVerified: false,
      t3: 'test_doubles',
      receipts,
    },
    null,
    2,
  ) + '\n',
);
console.log(
  'All six scenarios passed through the web proxy/API/independent worker. No browser or live T3 acceptance claimed.',
);
