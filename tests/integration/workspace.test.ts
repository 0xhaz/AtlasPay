import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../apps/api/src/app.ts';
import { createPool } from '../../apps/api/src/db.ts';
import { readConfig } from '../../apps/api/src/config.ts';
import { workspaceSchema } from '../../packages/contracts/workspace.ts';
import { reserveFunds, resetSession } from '../../apps/api/src/financial-store.ts';
import { quantity } from '../../packages/domain/quantities.ts';

test('coherent owned workspace uses normalized sources, trip data and current journal generation', async (t) => {
  const pool = createPool(),
    app = await buildApp(pool, { logger: false }),
    ids: string[] = [];
  t.after(async () => {
    for (const id of ids) await pool.query('DELETE FROM demo_sessions WHERE id=$1', [id]);
    await app.close();
  });
  async function enter() {
    const response = await app.inject({
      method: 'POST',
      url: '/v1/demo/sessions',
      headers: { origin: readConfig().WEB_ORIGIN },
      payload: {},
    });
    assert.equal(response.statusCode, 201, response.body);
    const session = response.json();
    ids.push(session.id);
    return { session, cookies: { atlaspay_demo: response.cookies[0].value } };
  }
  const a = await enter(),
    b = await enter();
  assert.equal((await app.inject('/v1/workspace')).statusCode, 401);
  const read = async (cookies: typeof a.cookies) => {
    const response = await app.inject({ url: '/v1/workspace', cookies });
    assert.equal(response.statusCode, 200, response.body);
    return workspaceSchema.parse(response.json());
  };
  const first = await read(a.cookies);
  assert.equal(first.sources.length, 4);
  assert.equal(first.trip!.city, 'Bangkok');
  assert.equal(first.integrations.t3, 'not_configured');
  assert.equal(first.activityOrigin, 'test_fixture');
  await pool.query(
    "UPDATE funding_accounts SET name='Owned renamed source' WHERE session_id=$1 AND generation=1 AND id='source_bank'",
    [a.session.id],
  );
  assert.equal(
    (await read(a.cookies)).sources.find((source) => source.id === 'source_bank')!.name,
    'Owned renamed source',
  );
  assert.equal(
    (await read(b.cookies)).sources.find((source) => source.id === 'source_bank')!.name,
    'MYR account',
  );
  await reserveFunds(
    pool,
    { sessionId: a.session.id, generation: 1, environment: 'simulation' },
    { key: 'workspace-test', accountRef: 'source_wallet', amount: quantity('fixture:usdc', '1') },
  );
  const held = (await read(a.cookies)).balances.find(
    (balance) => balance.accountRef === 'source_wallet',
  )!;
  assert.deepEqual(held.available, quantity('fixture:usdc', '425999999'));

  await resetSession(pool, a.session.id, 1);
  const reset = await read(a.cookies);
  assert.equal(reset.generation, 2);
  assert.equal(reset.session.generation, 2);
  assert.notEqual(reset.session.csrfToken, first.session.csrfToken);
  assert.ok(reset.sources.every((source) => source.generation === 2));
  assert.ok(reset.balances.every((balance) => balance.generation === 2));
  await pool.query('DELETE FROM trips WHERE session_id=$1 AND generation=2', [a.session.id]);
  assert.equal((await read(a.cookies)).trip, null);
  await pool.query("UPDATE demo_sessions SET expires_at=now()-interval '1 second' WHERE id=$1", [
    a.session.id,
  ]);
  assert.equal((await app.inject({ url: '/v1/workspace', cookies: a.cookies })).statusCode, 401);
});
