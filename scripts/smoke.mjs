import { setTimeout as delay } from 'node:timers/promises';
import { assistantStateSchema } from '../packages/contracts/assistant.ts';
import { privacyStateSchema } from '../packages/contracts/privacy.ts';
import { simulationDetailSchema } from '../packages/contracts/simulation.ts';
import { randomUUID } from 'node:crypto';
import { merchantQr, personalQr } from '../packages/fixtures/qr.ts';
const origin = process.env.WEB_ORIGIN || 'http://localhost:3100';
const ready = await fetch(`${origin}/api/health/ready`);
if (!ready.ok) throw new Error('API/database readiness failed');
const entry = await fetch(`${origin}/api/v1/demo/sessions`, {
  method: 'POST',
  headers: { Origin: origin, 'Content-Type': 'application/json' },
  body: '{}',
});
if (!entry.ok) throw new Error(`Demo entry failed: ${entry.status}`);
const session = await entry.json();
const cookie = entry.headers.get('set-cookie')?.split(';')[0];
if (!cookie) throw new Error('Demo session cookie missing');
let cleanupFailed;
try {
  const workspaceResponse = await fetch(`${origin}/api/v1/workspace`, {
    headers: { Cookie: cookie },
  });
  const workspace = await workspaceResponse.json();
  if (
    !workspaceResponse.ok ||
    workspace.session?.id !== session.id ||
    workspace.sources?.length !== 4 ||
    workspace.balances?.some(
      (balance) => balance.sessionId !== session.id || balance.generation !== workspace.generation,
    )
  )
    throw new Error('Coherent owned workspace failed');
  const assistantResponse = await fetch(`${origin}/api/v1/assistant`, {
    headers: { Cookie: cookie },
  });
  if (!assistantResponse.ok) throw new Error('Passive assistant state read failed');
  const assistantState = assistantStateSchema.parse(await assistantResponse.json());
  if (
    assistantState.sessionId !== session.id ||
    assistantState.preferences.version !== 1 ||
    !assistantState.continuity.some((fact) => fact.id === 'PRIVATE_UNAVAILABLE')
  )
    throw new Error('Owned assistant context failed');
  const privacyResponse = await fetch(`${origin}/api/v1/privacy`, { headers: { Cookie: cookie } });
  if (!privacyResponse.ok) throw new Error('Passive private readiness read failed');
  const privacyState = privacyStateSchema.parse(await privacyResponse.json());
  if (privacyState.sessionId !== session.id || privacyState.latest !== null)
    throw new Error('Owned private readiness state failed');
  const dashboard = await fetch(`${origin}/api/v1/dashboard`, { headers: { Cookie: cookie } });
  if (!dashboard.ok || (await dashboard.json()).environment !== 'simulation')
    throw new Error('Owned dashboard failed');
  const balances = await fetch(`${origin}/api/v1/balances`, { headers: { Cookie: cookie } });
  if (
    !balances.ok ||
    (await balances.json()).balances.find((balance) => balance.accountRef === 'source_wallet')
      ?.available.atomic !== '426000000'
  )
    throw new Error('Journal-derived canonical balance failed');
  const scenarios = await fetch(`${origin}/api/v1/demo/scenarios`, { headers: { Cookie: cookie } });
  const catalog = await scenarios.json();
  if (!scenarios.ok || catalog.definitions?.length !== 6 || catalog.executionImplemented !== true)
    throw new Error('Scenario fixture catalog failed');
  const reviewHeaders = {
    Cookie: cookie,
    Origin: origin,
    'Content-Type': 'application/json',
    'X-CSRF-Token': session.csrfToken,
  };
  async function postReview(path, body) {
    const response = await fetch(`${origin}/api/v1/reviews${path}`, {
      method: 'POST',
      headers: reviewHeaders,
      body: JSON.stringify({ generation: session.generation, key: randomUUID(), ...body }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(`QR review failed: ${response.status}`);
    return payload;
  }
  const personal = await postReview('', { qr: personalQr });
  if (personal.review.quotes.length || personal.review.assessment.accountType !== 'personal')
    throw new Error('Personal QR not blocked');
  const { review } = await postReview('', { qr: merchantQr });
  if (review.quotes.length !== 2 || review.quotes[0].totalSourceDebit.atomic !== '45000000')
    throw new Error('Merchant route review failed');
  const confirmed = await postReview('/confirm', {
    reviewRef: review.id,
    intentVersion: review.intent.version,
    quoteRef: review.quotes[0].id,
    routeDigest: review.quotes[0].routeDigest,
    nonce: review.nonce,
    confirmSimulation: true,
  });
  if (confirmed.approval.authority !== 'SIMULATION_ONLY' || confirmed.approval.consumedAt !== null)
    throw new Error('Simulation approval failed');
  const restored = await fetch(`${origin}/api/v1/reviews/latest`, { headers: { Cookie: cookie } });
  if (!restored.ok || (await restored.json()).approval.id !== confirmed.approval.id)
    throw new Error('Review persistence failed');
  const afterReview = await fetch(`${origin}/api/v1/balances`, { headers: { Cookie: cookie } });
  if (
    !afterReview.ok ||
    (await afterReview.json()).balances.find((balance) => balance.accountRef === 'source_wallet')
      .available.atomic !== '426000000'
  )
    throw new Error('Review unexpectedly moved funds');
  const simulationKey = randomUUID();
  const startBody = {
    generation: session.generation,
    key: simulationKey,
    reviewRef: review.id,
    scenarioId: 'S06',
  };
  const started = await fetch(`${origin}/api/v1/simulations/scenarios`, {
    method: 'POST',
    headers: reviewHeaders,
    body: JSON.stringify(startBody),
  });
  if (!started.ok) throw new Error('Simulation start failed');
  const initialRun = simulationDetailSchema.parse(await started.json());
  const replay = await fetch(`${origin}/api/v1/simulations/scenarios`, {
    method: 'POST',
    headers: reviewHeaders,
    body: JSON.stringify(startBody),
  });
  if (!replay.ok || (await replay.json()).run.id !== initialRun.run.id)
    throw new Error('Simulation idempotency failed');
  let completed = null;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const status = await fetch(`${origin}/api/v1/simulations/${initialRun.run.id}`, {
      headers: { Cookie: cookie },
    });
    if (!status.ok) throw new Error('Owned simulation status failed');
    const detail = simulationDetailSchema.parse(await status.json());
    if (detail.run.state === 'FINISHED') {
      completed = detail;
      break;
    }
    await delay(500);
  }
  if (
    completed?.run.outcome !== 'RECOVERY_REQUIRED' ||
    completed.recovery?.fundsLocation !== 'CONVERTED_HELD'
  )
    throw new Error('Worker did not produce the expected recovery case');
  const finalBalances = await fetch(`${origin}/api/v1/balances`, { headers: { Cookie: cookie } });
  const finalState = await finalBalances.json();
  if (
    !finalBalances.ok ||
    finalState.balances.find((balance) => balance.accountRef === 'source_wallet').available
      .atomic !== '381000000' ||
    finalState.balances.find((balance) => balance.accountRef === 'source_converted').underRecovery
      .minor !== '150000'
  )
    throw new Error('Converted funds were not preserved under recovery');
  const persisted = await fetch(`${origin}/api/v1/simulations`, { headers: { Cookie: cookie } });
  if (!persisted.ok || (await persisted.json()).simulations[0].run.id !== initialRun.run.id)
    throw new Error('Persisted activity failed');
  const page = await fetch(origin);
  if (!page.ok) throw new Error('Web page failed');
  const landing = await page.text();
  if (!landing.includes('id="hero-title"') || !landing.includes('href="/app"'))
    throw new Error('Landing page or demo link failed');
  const appPage = await fetch(`${origin}/app`);
  if (!appPage.ok || !(await appPage.text()).includes('atlas'))
    throw new Error('Demo app route failed');
} finally {
  const signOut = await fetch(`${origin}/api/v1/demo/session`, {
    method: 'DELETE',
    headers: { Cookie: cookie, Origin: origin, 'X-CSRF-Token': session.csrfToken },
  }).catch(() => null);
  cleanupFailed = !signOut?.ok;
}
if (cleanupFailed) throw new Error('Smoke session cleanup failed');
console.log(
  'PASS: web → same-origin API → PostgreSQL → owned workspace → passive private/assistant state → blocked personal QR → merchant review → atomic simulator start → durable worker → PayRescue with converted THB preserved. No model or T3 invocation was requested. Live AI is verified separately with demo:ai:smoke.',
);
