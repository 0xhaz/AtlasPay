import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractExamples } from '../packages/fixtures/contract-examples.ts';
import { workspaceSchema } from '../packages/contracts/workspace.ts';
import { simulationDetailSchema } from '../packages/contracts/simulation.ts';
import { createSimulationClient } from '../apps/web/lib/simulation-client.ts';

test('simulation client performs bounded owned reads and explicit same-origin mutations', async () => {
  const workspace = workspaceSchema.parse(contractExamples.Workspace),
    calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(
      JSON.stringify(
        init.method === 'POST'
          ? contractExamples.SimulationDetail
          : contractExamples.SimulationList,
      ),
      { headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;
  const client = createSimulationClient(fetcher),
    signal = new AbortController().signal;
  const items = await client.list(workspace, signal);
  assert.equal(items.length, 1);
  assert.equal(calls[0].url, '/api/v1/simulations');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.body, undefined);
  await client.start(workspace, signal, {
    reviewRef: 'review_personal_example',
    scenarioId: 'S02',
    key: 'stable-key',
  });
  assert.equal(calls[1].url, '/api/v1/simulations/scenarios');
  assert.equal(calls[1].init.credentials, 'same-origin');
  assert.equal(calls[1].init.cache, 'no-store');
  assert.equal(
    (calls[1].init.headers as Record<string, string>)['X-CSRF-Token'],
    workspace.session.csrfToken,
  );
  assert.equal(JSON.parse(calls[1].init.body as string).generation, workspace.generation);
});
test('status validation rejects mixed generations and false paid receipts', () => {
  const detail = simulationDetailSchema.parse(contractExamples.SimulationDetail);
  assert.equal(
    simulationDetailSchema.safeParse({ ...detail, run: { ...detail.run, generation: 2 } }).success,
    false,
  );
  assert.equal(
    simulationDetailSchema.safeParse({
      ...detail,
      receipt: {
        sessionId: detail.sessionId,
        generation: detail.generation,
        environment: 'simulation',
        id: 'receipt_fake',
        attemptRef: 'attempt_missing',
        runRef: detail.run.id,
        merchantName: 'Fake paid fixture',
        merchantAmount: contractExamples.FiatMoney,
        totalSourceDebit: contractExamples.TokenMoney,
        paidAt: detail.run.updatedAt,
        provenance: 'ATLASPAY_SIMULATOR_NO_LIVE_FUNDS',
      },
    }).success,
    false,
  );
});
test('lost start responses are never automatically retried and duplicate errors point to the original record', async () => {
  const workspace = workspaceSchema.parse(contractExamples.Workspace),
    signal = new AbortController().signal;
  let calls = 0;
  const lost = createSimulationClient((async () => {
    calls++;
    throw new TypeError('network error');
  }) as typeof fetch);
  await assert.rejects(
    lost.start(workspace, signal, { reviewRef: 'review', scenarioId: 'S01', key: 'stable' }),
    /Refresh status before retrying/,
  );
  assert.equal(calls, 1);
  const duplicate = createSimulationClient(
    (async () =>
      new Response(JSON.stringify({ error: { code: 'PAYMENT_ALREADY_TRACKED' } }), {
        status: 409,
      })) as typeof fetch,
  );
  await assert.rejects(
    duplicate.start(workspace, signal, { reviewRef: 'review', scenarioId: 'S01', key: 'stable' }),
    /do not pay again/,
  );
});
