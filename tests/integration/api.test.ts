import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../apps/api/src/app.ts';
import { createPool } from '../../apps/api/src/db.ts';
import { readConfig } from '../../apps/api/src/config.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

test('local API session, isolation, CSRF and expiry against PostgreSQL', async (t) => {
  const pool = createPool();
  const app = await buildApp(pool, { logger: false });
  const ids: string[] = [];
  const origin = readConfig().WEB_ORIGIN;
  t.after(async () => {
    for (const id of ids) await pool.query('DELETE FROM demo_sessions WHERE id=$1', [id]);
    await app.close();
  });
  assert.equal((await app.inject('/health/ready')).statusCode, 200);
  assert.equal((await app.inject('/v1/dashboard')).statusCode, 401);
  const rejected = await app.inject({
    method: 'POST',
    url: '/v1/demo/sessions',
    headers: { origin: 'https://other.example' },
    payload: {},
  });
  assert.equal(rejected.statusCode, 403);
  const remote = await app.inject({
    method: 'POST',
    url: '/v1/demo/sessions',
    remoteAddress: '198.51.100.1',
    headers: { origin },
    payload: {},
  });
  assert.equal(remote.statusCode, 403);
  const created = await app.inject({
    method: 'POST',
    url: '/v1/demo/sessions',
    headers: { origin },
    payload: {},
  });
  assert.equal(created.statusCode, 201);
  const session = created.json();
  ids.push(session.id);
  const cookie = created.cookies.find((cookie) => cookie.name === 'atlaspay_demo')!;
  const cookies = { atlaspay_demo: cookie.value };
  assert.match(created.headers['set-cookie'] as string, /HttpOnly/);
  assert.match(created.headers['set-cookie'] as string, /SameSite=Strict/);
  const stored = await pool.query('SELECT token_hash FROM demo_sessions WHERE id=$1', [session.id]);
  assert.notEqual(stored.rows[0].token_hash, cookie.value);
  assert.equal(
    (await app.inject({ url: '/v1/dashboard', cookies })).json().environment,
    'simulation',
  );
  const replay = await app.inject({
    method: 'POST',
    url: '/v1/demo/sessions',
    headers: { origin },
    cookies,
    payload: {},
  });
  assert.equal(replay.json().id, session.id);
  const second = await app.inject({
    method: 'POST',
    url: '/v1/demo/sessions',
    headers: { origin },
    payload: {},
  });
  const other = second.json();
  ids.push(other.id);
  const secondCookies = { atlaspay_demo: second.cookies[0].value };
  await pool.query(
    "UPDATE demo_snapshots SET snapshot=jsonb_set(snapshot,'{persona,firstName}','\"Isolated\"') WHERE session_id=$1",
    [session.id],
  );
  assert.equal(
    (await app.inject({ url: '/v1/dashboard', cookies })).json().persona.firstName,
    'Isolated',
  );
  assert.equal(
    (await app.inject({ url: '/v1/dashboard', cookies: secondCookies })).json().persona.firstName,
    'Amina',
  );
  await promisify(execFile)(process.execPath, [
    '--import',
    'tsx',
    'scripts/reset.ts',
    `--session=${session.id}`,
    '--generation=1',
    '--confirm',
  ]);
  const resetSession = (await app.inject({ url: '/v1/demo/session', cookies })).json();
  assert.equal(resetSession.generation, 2);
  assert.notEqual(resetSession.csrfToken, session.csrfToken);
  assert.equal(
    (await app.inject({ url: '/v1/dashboard', cookies })).json().persona.firstName,
    'Amina',
  );
  assert.equal(
    (await app.inject({ url: '/v1/demo/session', cookies: secondCookies })).json().generation,
    1,
  );
  assert.equal(
    (await app.inject({ method: 'DELETE', url: '/v1/demo/session', headers: { origin }, cookies }))
      .statusCode,
    403,
  );
  assert.equal(
    (
      await app.inject({
        method: 'DELETE',
        url: '/v1/demo/session',
        headers: { origin, 'x-csrf-token': session.csrfToken },
        cookies,
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await app.inject({
        method: 'DELETE',
        url: '/v1/demo/session',
        headers: { origin, 'x-csrf-token': resetSession.csrfToken },
        cookies,
      })
    ).statusCode,
    200,
  );
  assert.equal((await app.inject({ url: '/v1/dashboard', cookies })).statusCode, 401);
  await pool.query("UPDATE demo_sessions SET expires_at=now()-interval '1 second' WHERE id=$1", [
    other.id,
  ]);
  assert.equal(
    (await app.inject({ url: '/v1/dashboard', cookies: secondCookies })).statusCode,
    401,
  );
});
