import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../../apps/api/src/app.ts';
import { createPool } from '../../apps/api/src/db.ts';
import { advanceClock, readBalances, withGeneration } from '../../apps/api/src/financial-store.ts';
import { readSimulation } from '../../apps/api/src/simulation-store.ts';
import { applySimulatorEvent } from '../../apps/worker/src/processor.ts';
import { simulationPersona } from '../../packages/test-support/simulator.ts';
import { simulationDetailSchema } from '../../packages/contracts/simulation.ts';

async function child(script: string, args: string[] = []) {
  return new Promise<{ code: number | null; signal: NodeJS.Signals | null; output: string }>(
    (resolve, reject) => {
      const task = spawn(process.execPath, ['--import', 'tsx', script, ...args], {
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      task.stdout.on('data', (value) => {
        output += value;
      });
      task.stderr.on('data', (value) => {
        output += value;
      });
      task.on('error', reject);
      task.on('close', (code, signal) => resolve({ code, signal, output }));
    },
  );
}
test('actual worker process death rolls back all event effects and separate workers resume exactly once', async (t) => {
  const pool = createPool(),
    app = await buildApp(pool, { logger: false }),
    a = await simulationPersona(app);
  t.after(async () => {
    await pool.query('DELETE FROM demo_sessions WHERE id=$1', [a.session.id]);
    await app.close();
  });
  const { review } = await a.prepare();
  const start = await a.post('/v1/simulations/scenarios', {
    reviewRef: review.id,
    scenarioId: 'S06',
  });
  assert.equal(start.statusCode, 200, start.body);
  const detail = simulationDetailSchema.parse(start.json()),
    eventId = `${detail.attempt!.id}:step:0`;
  await advanceClock(pool, a.scope, 10, randomUUID());
  const killed = await child('packages/test-support/crash-simulator.ts', [
    a.session.id,
    '1',
    eventId,
  ]);
  assert.equal(killed.signal, 'SIGKILL', killed.output);
  const afterCrash = await withGeneration(pool, a.scope, (context) =>
    readSimulation(context, detail.run.id),
  );
  assert.equal(afterCrash.attempt!.state, 'FUNDING_PENDING');
  assert.equal(afterCrash.timeline.length, 2);
  assert.equal(
    (
      await pool.query('SELECT processed_at FROM outbox_events WHERE session_id=$1 AND id=$2', [
        a.session.id,
        eventId,
      ])
    ).rows[0].processed_at,
    null,
  );
  assert.equal(
    (await pool.query('SELECT count(*) FROM inbox_events WHERE session_id=$1', [a.session.id]))
      .rows[0].count,
    '0',
  );
  const balances = await withGeneration(pool, a.scope, readBalances);
  assert.equal(
    'atomic' in balances.balances.find((b) => b.accountRef === 'source_wallet')!.reserved &&
      (
        balances.balances.find((b) => b.accountRef === 'source_wallet')!.reserved as {
          atomic: string;
        }
      ).atomic,
    '69000000',
  );
  const resumed = await Promise.all([
    child('apps/worker/src/main.ts', ['--once']),
    child('apps/worker/src/main.ts', ['--once']),
  ]);
  for (const result of resumed) assert.equal(result.code, 0, result.output);
  const final = await withGeneration(pool, a.scope, (context) =>
    readSimulation(context, detail.run.id),
  );
  assert.equal(final.attempt!.state, 'RECOVERY_REQUIRED');
  assert.equal(final.attempt!.version, 3);
  assert.equal(final.recovery!.fundsLocation, 'CONVERTED_HELD');
  assert.equal(final.timeline.length, 4);
  assert.equal(
    (await pool.query('SELECT count(*) FROM inbox_events WHERE session_id=$1', [a.session.id]))
      .rows[0].count,
    '2',
  );
  assert.equal(
    (
      await pool.query(
        "SELECT count(*) FROM journal_entries WHERE session_id=$1 AND operation_ref LIKE '%:convert:source'",
        [a.session.id],
      )
    ).rows[0].count,
    '1',
  );
});
test('future, stale and forged simulator events cannot bypass the versioned plan', async (t) => {
  const pool = createPool(),
    app = await buildApp(pool, { logger: false }),
    a = await simulationPersona(app);
  t.after(async () => {
    await pool.query('DELETE FROM demo_sessions WHERE id=$1', [a.session.id]);
    await app.close();
  });
  const { review } = await a.prepare(),
    start = await a.post('/v1/simulations/scenarios', { reviewRef: review.id, scenarioId: 'S01' }),
    detail = simulationDetailSchema.parse(start.json());
  const first = `${detail.attempt!.id}:step:0`,
    second = `${detail.attempt!.id}:step:1`;
  assert.equal(
    await withGeneration(pool, a.scope, (ctx) => applySimulatorEvent(ctx, first)),
    false,
  ); // Not due.
  await advanceClock(pool, a.scope, 10, randomUUID());
  assert.equal(
    await withGeneration(pool, a.scope, (ctx) => applySimulatorEvent(ctx, second)),
    false,
  ); // Future version.
  await pool.query(
    "INSERT INTO outbox_events(session_id,generation,id,type,payload,occurred_at) SELECT session_id,generation,id||':forged',type,payload,occurred_at FROM outbox_events WHERE session_id=$1 AND id=$2",
    [a.session.id, first],
  );
  assert.equal(
    await withGeneration(pool, a.scope, (ctx) => applySimulatorEvent(ctx, `${first}:forged`)),
    false,
  );
  await pool.query(
    "INSERT INTO outbox_events(session_id,generation,id,type,payload,occurred_at) SELECT session_id,generation,id||':missing',type,jsonb_set(payload,'{runRef}','\"sim_foreign_or_missing\"'),occurred_at FROM outbox_events WHERE session_id=$1 AND id=$2",
    [a.session.id, first],
  );
  assert.equal(
    await withGeneration(pool, a.scope, (ctx) => applySimulatorEvent(ctx, `${first}:missing`)),
    false,
  );
  assert.equal(
    (
      await pool.query('SELECT payload FROM inbox_events WHERE session_id=$1 AND id=$2', [
        a.session.id,
        `${first}:missing`,
      ])
    ).rows[0].payload.effect,
    'INVALID_BINDING',
  );
  assert.equal(
    (
      await pool.query('SELECT payload FROM inbox_events WHERE session_id=$1 AND id=$2', [
        a.session.id,
        `${first}:forged`,
      ])
    ).rows[0].payload.effect,
    'INVALID_BINDING',
  );
  await assert.rejects(
    pool.query(
      "UPDATE outbox_events SET payload=jsonb_set(payload,'{expectedVersion}','3') WHERE session_id=$1 AND id=$2",
      [a.session.id, first],
    ),
    /immutable/,
  );
  await assert.rejects(
    pool.query(
      "UPDATE simulation_approvals SET payload=jsonb_set(payload,'{routeDigest}','\"forged\"') WHERE session_id=$1 AND id=$2",
      [a.session.id, detail.approval!.id],
    ),
    /immutable/,
  );
  assert.equal(await withGeneration(pool, a.scope, (ctx) => applySimulatorEvent(ctx, first)), true);
  assert.equal(
    await withGeneration(pool, a.scope, (ctx) => applySimulatorEvent(ctx, first)),
    false,
  );
  assert.equal(
    await withGeneration(pool, a.scope, (ctx) => applySimulatorEvent(ctx, second)),
    true,
  );
  assert.equal(
    (await withGeneration(pool, a.scope, (ctx) => readSimulation(ctx, detail.run.id))).attempt!
      .state,
    'PAID',
  );
});
