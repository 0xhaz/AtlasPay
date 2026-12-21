import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../../apps/api/src/app.ts';
import { createPool } from '../../apps/api/src/db.ts';
import {
  advanceClock,
  resetSession,
  withGeneration,
  readBalances,
  reserveFunds,
} from '../../apps/api/src/financial-store.ts';
import { applySimulatorEvent, processSimulatorBatch } from '../../apps/worker/src/processor.ts';
import { readSimulation } from '../../apps/api/src/simulation-store.ts';
import { simulationPersona } from '../../packages/test-support/simulator.ts';
import { quantity } from '../../packages/domain/quantities.ts';
import { simulationDetailSchema } from '../../packages/contracts/simulation.ts';

test('durable isolated simulator executes S01–S06 with balanced funds and no duplicate authority', async (t) => {
  const pool = createPool(),
    app = await buildApp(pool, { logger: false }),
    ids: string[] = [];
  t.after(async () => {
    for (const id of ids) await pool.query('DELETE FROM demo_sessions WHERE id=$1', [id]);
    await app.close();
  });
  async function persona() {
    const a = await simulationPersona(app);
    ids.push(a.session.id);
    return a;
  }
  const runIds = new Map<string, string>();
  for (const scenarioId of ['S01', 'S02', 'S03', 'S04', 'S05', 'S06'] as const)
    await t.test(scenarioId, async () => {
      const a = await persona(),
        { review } = await a.prepare(scenarioId === 'S02');
      const initial = await withGeneration(pool, a.scope, readBalances);
      const key = randomUUID();
      const response = await a.post('/v1/simulations/scenarios', {
        key,
        reviewRef: review.id,
        scenarioId,
      });
      assert.equal(response.statusCode, 200, response.body);
      const started = simulationDetailSchema.parse(response.json());
      runIds.set(scenarioId, started.run.id);
      const replay = await a.post('/v1/simulations/scenarios', {
        key,
        reviewRef: review.id,
        scenarioId,
      });
      assert.deepEqual(replay.json(), started);
      assert.equal(
        (
          await a.post('/v1/simulations/scenarios', {
            key,
            reviewRef: review.id,
            scenarioId: scenarioId === 'S01' ? 'S06' : 'S01',
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (await a.post('/v1/simulations/scenarios', { reviewRef: review.id, scenarioId })).json()
          .error.code,
        'APPROVAL_USED',
      );
      if (['S01', 'S05', 'S06'].includes(scenarioId)) {
        assert.equal(started.attempt!.state, 'FUNDING_PENDING');
        assert.equal(started.approval!.consumedAt !== null, true);
        await advanceClock(pool, a.scope, 10, randomUUID());
        await Promise.all([processSimulatorBatch(pool), processSimulatorBatch(pool)]);
      }
      const read = await app.inject({
        url: `/v1/simulations/${started.run.id}`,
        cookies: a.cookies,
      });
      assert.equal(read.statusCode, 200, read.body);
      const detail = simulationDetailSchema.parse(read.json());
      const expected = {
        S01: 'PAID',
        S02: 'BLOCKED_NO_DEBIT',
        S03: 'DENIED_NO_DEBIT',
        S04: 'EXPIRED_REVIEW_REQUIRED',
        S05: 'STATUS_UNKNOWN',
        S06: 'RECOVERY_REQUIRED',
      };
      assert.equal(detail.run.outcome, expected[scenarioId]);
      assert.equal(detail.run.state, 'FINISHED');
      const balances = await withGeneration(pool, a.scope, readBalances),
        wallet = balances.balances.find((b) => b.accountRef === 'source_wallet')!,
        converted = balances.balances.find((b) => b.accountRef === 'source_converted')!;
      if (['S02', 'S03', 'S04'].includes(scenarioId)) {
        assert.deepEqual(balances.balances, initial.balances);
        assert.equal(detail.receipt, null);
      } else {
        assert.equal('atomic' in wallet.available && wallet.available.atomic, '381000000');
        assert.equal(
          'atomic' in wallet.reserved && wallet.reserved.atomic,
          scenarioId === 'S05' ? '69000000' : '24000000',
        );
        assert.equal(
          'minor' in converted.underRecovery && converted.underRecovery.minor,
          scenarioId === 'S06' ? '150000' : '0',
        );
        assert.equal('minor' in converted.reserved && converted.reserved.minor, '0');
        assert.equal(detail.receipt !== null, scenarioId === 'S01');
        if (scenarioId === 'S05' || scenarioId === 'S06') {
          assert.equal(detail.recovery!.responsibleParty, 'ATLASPAY_SIMULATOR');
          assert.equal(
            detail.recovery!.fundsLocation,
            scenarioId === 'S05' ? 'SOURCE' : 'CONVERTED_HELD',
          );
        }
        const events = await pool.query(
          "SELECT id FROM outbox_events WHERE session_id=$1 AND type LIKE 'SIM_%' ORDER BY id",
          [a.session.id],
        );
        const journalBefore = await pool.query(
          'SELECT count(*) FROM journal_entries WHERE session_id=$1',
          [a.session.id],
        );
        for (const event of events.rows)
          assert.equal(
            await withGeneration(pool, a.scope, (context) =>
              applySimulatorEvent(context, event.id),
            ),
            false,
          );
        assert.equal(
          (
            await pool.query('SELECT count(*) FROM journal_entries WHERE session_id=$1', [
              a.session.id,
            ])
          ).rows[0].count,
          journalBefore.rows[0].count,
        );
        assert.deepEqual(
          (
            await app.inject({ url: `/v1/simulations/${started.run.id}`, cookies: a.cookies })
          ).json(),
          detail,
        );
        const again = await a.prepare();
        assert.equal(
          (
            await a.post('/v1/simulations/scenarios', {
              reviewRef: again.review.id,
              scenarioId: 'S01',
            })
          ).json().error.code,
          'PAYMENT_ALREADY_TRACKED',
        );
      }
      const invariant = await pool.query(
        'SELECT asset_id,entry_ref,sum(units)::text FROM journal_postings WHERE session_id=$1 GROUP BY asset_id,entry_ref HAVING sum(units)<>0',
        [a.session.id],
      );
      assert.equal(invariant.rowCount, 0);
      assert.equal(
        (await app.inject({ url: '/v1/demo/scenarios', cookies: a.cookies })).json().definitions
          .length,
        6,
      );
      const stranger = await persona();
      assert.equal(
        (await app.inject({ url: `/v1/simulations/${detail.run.id}`, cookies: stranger.cookies }))
          .statusCode,
        404,
      );
    });
  await t.test(
    'concurrent start requests reserve once and consumed approvals cannot be replayed under another key',
    async () => {
      const a = await persona(),
        { review } = await a.prepare(),
        key = randomUUID();
      const requests = await Promise.all([
        a.post('/v1/simulations/scenarios', { key, reviewRef: review.id, scenarioId: 'S01' }),
        a.post('/v1/simulations/scenarios', { key, reviewRef: review.id, scenarioId: 'S01' }),
      ]);
      assert.ok(requests.every((response) => response.statusCode === 200));
      assert.deepEqual(requests[0].json(), requests[1].json());
      assert.equal(
        (await a.post('/v1/simulations/scenarios', { reviewRef: review.id, scenarioId: 'S01' }))
          .statusCode,
        409,
      );
      assert.equal(
        (
          await pool.query('SELECT count(*) FROM payment_attempts WHERE session_id=$1', [
            a.session.id,
          ])
        ).rows[0].count,
        '1',
      );
      const balances = await withGeneration(pool, a.scope, readBalances);
      const wallet = balances.balances.find((b) => b.accountRef === 'source_wallet')!;
      assert.deepEqual(wallet.available, quantity('fixture:usdc', '381000000'));
      assert.deepEqual(wallet.reserved, quantity('fixture:usdc', '69000000'));
    },
  );
  await t.test(
    'actual quote expiry and changed availability are rechecked when consuming approval',
    async () => {
      const a = await persona(),
        { review } = await a.prepare();
      await advanceClock(pool, a.scope, 121, randomUUID());
      const expired = await a.post('/v1/simulations/scenarios', {
        reviewRef: review.id,
        scenarioId: 'S01',
      });
      assert.equal(expired.statusCode, 200, expired.body);
      assert.equal(expired.json().attempt.state, 'EXPIRED');
      assert.equal(expired.json().run.policy, 'NOT_CHECKED');
      assert.equal(
        (await pool.query('SELECT count(*) FROM outbox_events WHERE session_id=$1', [a.session.id]))
          .rows[0].count,
        '0',
      );
      const b = await persona(),
        prepared = await b.prepare();
      await reserveFunds(pool, b.scope, {
        key: randomUUID(),
        accountRef: 'source_wallet',
        amount: quantity('fixture:usdc', '400000000'),
      });
      const insufficient = await b.post('/v1/simulations/scenarios', {
        reviewRef: prepared.review.id,
        scenarioId: 'S01',
      });
      assert.equal(insufficient.json().error.code, 'INSUFFICIENT_AVAILABLE_FUNDS');
      assert.equal(
        (
          await pool.query('SELECT count(*) FROM simulation_runs WHERE session_id=$1', [
            b.session.id,
          ])
        ).rows[0].count,
        '0',
      );
      assert.equal(
        (
          await pool.query('SELECT payload FROM simulation_approvals WHERE session_id=$1', [
            b.session.id,
          ])
        ).rows[0].payload.consumedAt,
        null,
      );
    },
  );
  await t.test('CSRF, strict payload, generation and ordinary execution boundaries', async () => {
    const a = await persona(),
      { review } = await a.prepare();
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/simulations/scenarios',
          cookies: a.cookies,
          payload: {},
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await a.post('/v1/simulations/scenarios', {
          reviewRef: review.id,
          scenarioId: 'S01',
          amount: '1',
        })
      ).statusCode,
      400,
    );
    assert.equal(
      (
        await a.post('/v1/simulations/scenarios', {
          reviewRef: review.id,
          scenarioId: 'S01',
          generation: 2,
        })
      ).statusCode,
      409,
    );
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/payments/execute',
          cookies: a.cookies,
          payload: {},
        })
      ).statusCode,
      404,
    );
  });
  await t.test('rollback restores approval, reserve, attempt, run and queue together', async () => {
    const a = await persona(),
      { review } = await a.prepare();
    const { startSimulation } = await import('../../apps/api/src/simulation-store.ts');
    await assert.rejects(
      withGeneration(pool, a.scope, async (context) => {
        await startSimulation(context, {
          generation: 1,
          key: 'rollback',
          reviewRef: review.id,
          scenarioId: 'S01',
        });
        throw new Error('crash before commit');
      }),
      /crash/,
    );
    const rows = await pool.query(
      'SELECT (SELECT count(*) FROM simulation_runs WHERE session_id=$1) AS runs,(SELECT count(*) FROM payment_attempts WHERE session_id=$1) AS attempts,(SELECT count(*) FROM outbox_events WHERE session_id=$1) AS events',
      [a.session.id],
    );
    assert.deepEqual(rows.rows[0], { runs: '0', attempts: '0', events: '0' });
    const result = await a.post('/v1/simulations/scenarios', {
      reviewRef: review.id,
      scenarioId: 'S01',
    });
    assert.equal(result.statusCode, 200, result.body);
  });
  await t.test('reset leaves old queued events unable to affect the new generation', async () => {
    const a = await persona(),
      { review } = await a.prepare();
    const res = await a.post('/v1/simulations/scenarios', {
      reviewRef: review.id,
      scenarioId: 'S01',
    });
    const detail = simulationDetailSchema.parse(res.json());
    await resetSession(pool, a.session.id, 1);
    await processSimulatorBatch(pool);
    await assert.rejects(
      withGeneration(pool, a.scope, (ctx) => readSimulation(ctx, detail.run.id)),
      /STALE_GENERATION/,
    );
    const balances = await withGeneration(pool, { ...a.scope, generation: 2 }, readBalances);
    assert.deepEqual(
      balances.balances.find((balance) => balance.accountRef === 'source_wallet')!.available,
      quantity('fixture:usdc', '426000000'),
    );
    assert.deepEqual(
      balances.balances.find((balance) => balance.accountRef === 'source_converted')!.underRecovery,
      quantity('fiat:THB', '0'),
    );
    assert.equal(
      (await app.inject({ url: '/v1/simulations', cookies: a.cookies })).json().simulations.length,
      0,
    );
  });
});
