import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { createPool } from '../../apps/api/src/db.ts';
import { buildApp } from '../../apps/api/src/app.ts';
import { readConfig } from '../../apps/api/src/config.ts';
import {
  advanceClock,
  appendJournal,
  readBalances,
  readScenarioCatalog,
  reserveFunds,
  resetSession,
  withGeneration,
} from '../../apps/api/src/financial-store.ts';
import { quantity } from '../../packages/domain/quantities.ts';
import type { Scope } from '../../packages/contracts/core.ts';

test('journal persistence, concurrency and generation isolation against PostgreSQL', async (t) => {
  const pool = createPool(),
    app = await buildApp(pool, { logger: false }),
    ids: string[] = [];
  t.after(async () => {
    for (const id of ids) await pool.query('DELETE FROM demo_sessions WHERE id=$1', [id]);
    await app.close();
  });
  async function enter() {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/demo/sessions',
      headers: { origin: readConfig().WEB_ORIGIN },
      payload: {},
    });
    assert.equal(res.statusCode, 201, res.body);
    const session = res.json();
    ids.push(session.id);
    return {
      scope: { sessionId: session.id, generation: 1, environment: 'simulation' } as Scope,
      cookies: { atlaspay_demo: res.cookies[0].value },
    };
  }
  const a = await enter(),
    b = await enter();
  await t.test(
    'legacy display snapshots upgrade without becoming a financial source of truth',
    async () => {
      const id = randomUUID(),
        token = randomBytes(32).toString('hex');
      ids.push(id);
      await pool.query(
        "INSERT INTO demo_sessions(id,token_hash,csrf_token,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",
        [id, createHash('sha256').update(token).digest('hex'), randomBytes(32).toString('hex')],
      );
      await pool.query(
        "INSERT INTO demo_snapshots(session_id,fixture_version,snapshot) SELECT $1,version,jsonb_set(jsonb_set(snapshot,'{persona,firstName}','\"Legacy\"'),'{wallet,available,minor}','\"999999\"') FROM fixture_templates WHERE version='atlaspay-demo-1'",
        [id],
      );
      const response = await app.inject({
        url: '/v1/dashboard',
        cookies: { atlaspay_demo: token },
      });
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(response.json().persona.firstName, 'Legacy');
      assert.equal(response.json().wallet.available.minor, '42600');
      assert.equal(response.json().fixtureVersion, 'atlaspay-demo-2');
      assert.equal(
        (await pool.query('SELECT fixture_version FROM demo_snapshots WHERE session_id=$1', [id]))
          .rows[0].fixture_version,
        'atlaspay-demo-1',
      );
    },
  );
  const balance = async (scope: Scope) =>
    (await withGeneration(pool, scope, readBalances)).balances.find(
      (x) => x.accountRef === 'source_wallet',
    )!;
  await t.test('exact journal read model separates pending, reserved and available', async () => {
    const wallet = await balance(a.scope);
    assert.deepEqual(wallet.available, quantity('fixture:usdc', '426000000'));
    assert.deepEqual(wallet.reserved, quantity('fixture:usdc', '24000000'));
    assert.deepEqual(wallet.confirmed, quantity('fixture:usdc', '450000000'));
    const api = await app.inject({ url: '/v1/balances', cookies: a.cookies });
    assert.equal(api.statusCode, 200);
    assert.deepEqual(
      api.json().balances.find((x: { accountRef: string }) => x.accountRef === 'source_bank')
        .pending,
      quantity('fiat:MYR', '12000'),
    );
    assert.equal((await app.inject({ url: '/v1/balances' })).statusCode, 401);
    const catalog = await app.inject({ url: '/v1/demo/scenarios', cookies: a.cookies });
    assert.equal(catalog.statusCode, 200);
    assert.equal(catalog.json().executionImplemented, true);
    assert.equal(catalog.json().definitions.length, 6);
  });
  await t.test(
    'replays reserve once, changed bodies conflict and dashboard follows ledger',
    async () => {
      const input = {
        key: 'reserve-once',
        accountRef: 'source_wallet',
        amount: quantity('fixture:usdc', '1000000'),
      };
      const first = await reserveFunds(pool, a.scope, input),
        again = await reserveFunds(pool, a.scope, input);
      assert.deepEqual(first, again);
      await assert.rejects(
        reserveFunds(pool, a.scope, { ...input, amount: quantity('fixture:usdc', '2000000') }),
        /IDEMPOTENCY_CONFLICT/,
      );
      assert.deepEqual((await balance(a.scope)).available, quantity('fixture:usdc', '425000000'));
      assert.deepEqual((await balance(b.scope)).available, quantity('fixture:usdc', '426000000'));
      const dashboard = (await app.inject({ url: '/v1/dashboard', cookies: a.cookies })).json();
      assert.equal(dashboard.wallet.available.minor, '42500');
      const events = await pool.query(
        'SELECT count(*)::int AS n FROM outbox_events WHERE session_id=$1 AND generation=1',
        [a.scope.sessionId],
      );
      assert.equal(events.rows[0].n, 1);
    },
  );
  await t.test('simultaneous reservations cannot overspend', async () => {
    const results = await Promise.allSettled(
      ['concurrent-a', 'concurrent-b'].map((key) =>
        reserveFunds(pool, a.scope, {
          key,
          accountRef: 'source_wallet',
          amount: quantity('fixture:usdc', '300000000'),
        }),
      ),
    );
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
    assert.deepEqual((await balance(a.scope)).available, quantity('fixture:usdc', '125000000'));
    assert.deepEqual((await balance(a.scope)).confirmed, quantity('fixture:usdc', '450000000'));
  });
  await t.test('SQL rejects unbalanced, fractional, mixed-asset and mutable journals', async () => {
    async function invalid(postings: { account: string; asset: string; units: string }[]) {
      return withGeneration(pool, b.scope, async ({ client, clock }) => {
        const id = `invalid_${randomUUID()}`;
        await client.query(
          "INSERT INTO journal_entries(session_id,generation,id,asset_id,operation_ref,evidence_ref,occurred_at) VALUES($1,1,$2,'fixture:usdc',$2,'fixture:test',$3)",
          [b.scope.sessionId, id, clock],
        );
        for (const [index, p] of postings.entries())
          await client.query(
            'INSERT INTO journal_postings(session_id,generation,entry_ref,ordinal,account_ref,asset_id,units) VALUES($1,1,$2,$3,$4,$5,$6)',
            [b.scope.sessionId, id, index, p.account, p.asset, p.units],
          );
      });
    }
    await assert.rejects(
      invalid([{ account: 'source_wallet:available', asset: 'fixture:usdc', units: '1' }]),
      /balance/,
    );
    await assert.rejects(
      invalid([{ account: 'source_wallet:available', asset: 'fixture:usdc', units: '1.5' }]),
    );
    await assert.rejects(
      invalid([{ account: 'source_bank:available', asset: 'fiat:MYR', units: '1' }]),
    );
    await assert.rejects(
      invalid([
        { account: 'source_wallet:available', asset: 'fixture:usdc', units: '-426000001' },
        { account: 'source_wallet:clearing', asset: 'fixture:usdc', units: '426000001' },
      ]),
      /negative/,
    );
    await assert.rejects(
      pool.query('UPDATE journal_postings SET units=units+1 WHERE session_id=$1', [
        b.scope.sessionId,
      ]),
      /immutable/,
    );
    await assert.rejects(
      pool.query(
        "INSERT INTO journal_postings(session_id,generation,entry_ref,ordinal,account_ref,asset_id,units) VALUES($1,1,'entry_seed_source_wallet_available',99,'source_wallet:available','fixture:usdc',1)",
        [b.scope.sessionId],
      ),
      /committed entry/,
    );
    assert.deepEqual((await balance(b.scope)).available, quantity('fixture:usdc', '426000000'));
  });
  await t.test(
    'owner-scoped foreign keys and simulator-only outbox reject invalid references',
    async () => {
      await pool.query(
        "INSERT INTO merchant_assessments(session_id,generation,id,payload) VALUES($1,1,'only_b','{}')",
        [b.scope.sessionId],
      );
      await assert.rejects(
        pool.query(
          "INSERT INTO payment_intents(session_id,generation,id,assessment_ref,state,payload) VALUES($1,1,'cross-owner','only_b','DRAFT','{}')",
          [a.scope.sessionId],
        ),
        /foreign key/,
      );
      await assert.rejects(
        pool.query(
          "INSERT INTO outbox_events(session_id,generation,id,type,payload,destination,occurred_at) VALUES($1,1,'live','test','{}','live',now())",
          [a.scope.sessionId],
        ),
      );
    },
  );
  await t.test('rollback leaves no journal movement or queued event', async () => {
    await assert.rejects(
      withGeneration(pool, b.scope, async (context) => {
        await appendJournal(context, {
          id: 'rollback_entry',
          operation: 'rollback',
          asset: 'fixture:usdc',
          evidence: 'fixture:test',
          postings: [
            { account: 'source_wallet:available', units: -100n },
            { account: 'source_wallet:reserved', units: 100n },
          ],
        });
        throw new Error('simulated crash before commit');
      }),
      /simulated crash/,
    );
    assert.deepEqual((await balance(b.scope)).available, quantity('fixture:usdc', '426000000'));
    assert.equal(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM journal_entries WHERE session_id=$1 AND id='rollback_entry'",
          [b.scope.sessionId],
        )
      ).rows[0].n,
      0,
    );
  });
  await t.test('financial clock is durable, idempotent and isolated', async () => {
    const before = await withGeneration(pool, a.scope, readScenarioCatalog);
    const result = await advanceClock(pool, a.scope, 120, 'advance-once');
    assert.deepEqual(await advanceClock(pool, a.scope, 120, 'advance-once'), result);
    await assert.rejects(advanceClock(pool, a.scope, 121, 'advance-once'), /IDEMPOTENCY_CONFLICT/);
    assert.equal(Date.parse(result.logicalTime) - Date.parse(before.logicalTime), 120000);
    const reopened = createPool();
    try {
      assert.equal(
        (await withGeneration(reopened, a.scope, readBalances)).logicalTime,
        result.logicalTime,
      );
    } finally {
      await reopened.end();
    }
    assert.equal(
      (await withGeneration(pool, b.scope, readBalances)).logicalTime,
      before.logicalTime,
    );
  });
  await t.test(
    'reset restores baseline in a new generation, preserves history and rejects stale writes',
    async () => {
      await resetSession(pool, a.scope.sessionId, 1);
      const current = { ...a.scope, generation: 2 };
      assert.deepEqual((await balance(current)).available, quantity('fixture:usdc', '426000000'));
      assert.equal(
        (await withGeneration(pool, current, readBalances)).logicalTime,
        '2026-11-26T00:00:00.000Z',
      );
      await assert.rejects(
        reserveFunds(pool, a.scope, {
          key: 'late-result',
          accountRef: 'source_wallet',
          amount: quantity('fixture:usdc', '1'),
        }),
        /STALE_GENERATION/,
      );
      await assert.rejects(resetSession(pool, a.scope.sessionId, 1), /STALE_GENERATION/);
      assert.ok(
        (
          await pool.query(
            'SELECT count(*)::int AS n FROM journal_entries WHERE session_id=$1 AND generation=1',
            [a.scope.sessionId],
          )
        ).rows[0].n > 4,
      );
      assert.deepEqual((await balance(b.scope)).available, quantity('fixture:usdc', '426000000'));
    },
  );
});
