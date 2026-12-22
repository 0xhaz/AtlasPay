import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../apps/api/src/app.ts';
import { readConfig } from '../../apps/api/src/config.ts';
import { createPool } from '../../apps/api/src/db.ts';
const origin = 'https://atlaspay.example',
  secret = '2'.repeat(64);
test('hosted entry, persistent limits, secure cookie and CSRF work behind the authenticated gateway', async (t) => {
  const pool = createPool();
  const config = readConfig({
    APP_DEPLOYMENT: 'hosted',
    WEB_ORIGIN: origin,
    DATABASE_URL: 'postgres://demo:fixture@postgres.railway.internal/railway',
    API_PROXY_SECRET: secret,
  });
  const app = await buildApp(pool, {
      config,
      logger: false,
      modelAdapter: null,
      privateAdapter: null,
    }),
    ids: string[] = [];
  const headers = { origin, 'x-atlaspay-proxy-secret': secret };
  t.after(async () => {
    for (const id of ids) await pool.query('DELETE FROM demo_sessions WHERE id=$1', [id]);
    await pool.query('DELETE FROM demo_entry_usage');
    await app.close();
  });
  await pool.query('DELETE FROM demo_entry_usage');
  await t.test(
    'direct backend access, forged proxy header and wrong browser origin are rejected',
    async () => {
      assert.equal((await app.inject('/health/ready')).statusCode, 200);
      assert.equal((await app.inject('/v1/workspace')).statusCode, 403);
      assert.equal(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/demo/sessions',
            headers: { origin, 'x-atlaspay-proxy-secret': 'wrong' },
            payload: {},
          })
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/demo/sessions',
            headers: { ...headers, origin: 'http://localhost:3100' },
            payload: {},
          })
        ).statusCode,
        403,
      );
    },
  );
  await t.test(
    'public code-free entry establishes an isolated secure session with origin and CSRF protections',
    async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/demo/sessions',
        headers,
        remoteAddress: '198.51.100.7',
        payload: {},
      });
      assert.equal(response.statusCode, 201, response.body);
      const session = response.json();
      ids.push(session.id);
      const cookie = response.cookies.find((c) => c.name === '__Host-atlaspay_demo')!;
      assert.ok(cookie);
      assert.match(response.headers['set-cookie'] as string, /Secure/);
      assert.match(response.headers['set-cookie'] as string, /HttpOnly/);
      assert.match(response.headers['set-cookie'] as string, /SameSite=Strict/);
      assert.doesNotMatch(response.headers['set-cookie'] as string, /Domain=/);
      const cookies = { '__Host-atlaspay_demo': cookie.value };
      assert.equal((await app.inject({ url: '/v1/workspace', headers, cookies })).statusCode, 200);
      const replay = await app.inject({
        method: 'POST',
        url: '/v1/demo/sessions',
        headers,
        cookies,
        payload: {},
      });
      assert.equal(replay.json().id, session.id);
      assert.equal(
        (await app.inject({ method: 'DELETE', url: '/v1/demo/session', headers, cookies }))
          .statusCode,
        403,
      );
      const signedOut = await app.inject({
        method: 'DELETE',
        url: '/v1/demo/session',
        headers: { ...headers, 'x-csrf-token': session.csrfToken },
        cookies,
      });
      assert.equal(signedOut.statusCode, 200);
      assert.match(signedOut.headers['set-cookie'] as string, /Secure/);
      assert.equal((await app.inject({ url: '/v1/workspace', headers, cookies })).statusCode, 401);
    },
  );
  await t.test(
    'public entry and session replay share a persistent minute budget without minting excess sessions',
    async () => {
      await pool.query('DELETE FROM demo_entry_usage');
      const initial = await app.inject({
        method: 'POST',
        url: '/v1/demo/sessions',
        headers,
        payload: {},
      });
      assert.equal(initial.statusCode, 201);
      ids.push(initial.json().id);
      const cookies = {
        '__Host-atlaspay_demo': initial.cookies.find((c) => c.name === '__Host-atlaspay_demo')!
          .value,
      };
      for (let i = 1; i < 30; i++) {
        const replay = await app.inject({
          method: 'POST',
          url: '/v1/demo/sessions',
          headers,
          cookies,
          payload: {},
        });
        assert.equal(replay.statusCode, 200);
        assert.equal(replay.json().id, initial.json().id);
      }
      const before = await pool.query('SELECT count(*) FROM demo_sessions');
      const denied = await app.inject({
        method: 'POST',
        url: '/v1/demo/sessions',
        headers,
        payload: {},
      });
      assert.equal(denied.statusCode, 429);
      assert.equal(denied.json().error.code, 'DEMO_ENTRY_LIMIT');
      assert.equal(
        (await pool.query('SELECT count(*) FROM demo_sessions')).rows[0].count,
        before.rows[0].count,
      );
      assert.equal(
        (await pool.query("SELECT attempts FROM demo_entry_usage WHERE period='minute'")).rows[0]
          .attempts,
        30,
      );
    },
  );
  await t.test(
    'daily session cap survives request rotation and rolls back session creation',
    async () => {
      await pool.query('DELETE FROM demo_entry_usage');
      await pool.query(
        "INSERT INTO demo_entry_usage(period,window_start,attempts) VALUES('day',date_trunc('day',clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC',200)",
      );
      const before = await pool.query('SELECT count(*) FROM demo_sessions');
      const response = await app.inject({
        method: 'POST',
        url: '/v1/demo/sessions',
        headers,
        payload: {},
      });
      assert.equal(response.statusCode, 429, response.body);
      assert.equal(
        (await pool.query('SELECT count(*) FROM demo_sessions')).rows[0].count,
        before.rows[0].count,
      );
      assert.equal(
        (await pool.query("SELECT attempts FROM demo_entry_usage WHERE period='day'")).rows[0]
          .attempts,
        200,
      );
    },
  );
});
