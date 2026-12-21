import { mkdir, writeFile } from 'node:fs/promises';
import { sessionSchema } from '../packages/contracts/core.ts';
import { assistantRunSchema } from '../packages/contracts/assistant.ts';
const origin = process.env.WEB_ORIGIN || 'http://localhost:3100';
// An isolated local API can be verified without restarting a user's running frontend.
const api = new URL(process.env.AI_SMOKE_API_URL || `${origin}/api`);
if (
  api.protocol !== 'http:' ||
  !['localhost', '127.0.0.1'].includes(api.hostname) ||
  api.username ||
  api.password ||
  api.search ||
  api.hash
)
  throw new Error('AI smoke verification supports a loopback HTTP API only.');
const endpoint = api.href.replace(/\/$/, '');
const ready = await fetch(`${endpoint}/health/ready`, { signal: AbortSignal.timeout(10000) });
if (!ready.ok || (await ready.json()).ai !== 'configured')
  throw new Error(
    'Configure ANTHROPIC_API_KEY (or CLAUDE_API_KEY) in the ignored root .env and restart pnpm dev before live AI verification. No provider call was made.',
  );
const entry = await fetch(`${endpoint}/v1/demo/sessions`, {
  method: 'POST',
  headers: { Origin: origin, 'Content-Type': 'application/json' },
  body: '{}',
  signal: AbortSignal.timeout(10000),
});
if (!entry.ok) throw new Error('Local demo entry failed.');
const session = sessionSchema.parse(await entry.json()),
  cookie = entry.headers.get('set-cookie')?.split(';')[0];
if (!cookie) throw new Error('Local demo cookie missing.');
try {
  const response = await fetch(`${endpoint}/v1/assistant/runs`, {
    method: 'POST',
    headers: {
      Origin: origin,
      Cookie: cookie,
      'Content-Type': 'application/json',
      'X-CSRF-Token': session.csrfToken,
    },
    body: JSON.stringify({
      generation: session.generation,
      key: `live_readiness_${session.id}`,
      workflow: 'readiness',
      reviewRef: null,
      paymentRef: null,
      preferenceText: null,
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok)
    throw new Error(
      `Local assistant request failed (${response.status}); no live acceptance recorded.`,
    );
  const run = assistantRunSchema.parse(await response.json());
  if (
    run.status !== 'SUCCEEDED' ||
    run.origin !== 'anthropic_live' ||
    run.receipt.toolCalls < 2 ||
    run.receipt.responseIds.length < 2
  )
    throw new Error(
      `AI check did not pass: ${run.errorCode ?? run.status}. No live acceptance recorded.`,
    );
  const evidence = {
    verifiedAt: new Date().toISOString(),
    financialEnvironment: run.environment,
    origin: run.origin,
    modelId: run.modelId,
    promptVersion: run.promptVersion,
    runId: run.id,
    receipt: run.receipt,
    toolWorkflow: 'readiness',
    t3: 'not_configured',
    financialAuthority: false,
  };
  await mkdir(new URL('../.local/', import.meta.url), { recursive: true });
  await writeFile(
    new URL('../.local/ai-smoke-evidence.json', import.meta.url),
    JSON.stringify(evidence, null, 2) + '\n',
  );
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  const cleanup = await fetch(`${endpoint}/v1/demo/session`, {
    method: 'DELETE',
    headers: { Origin: origin, Cookie: cookie, 'X-CSRF-Token': session.csrfToken },
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (!cleanup?.ok) console.error('AI smoke-owned session cleanup did not complete.');
}
