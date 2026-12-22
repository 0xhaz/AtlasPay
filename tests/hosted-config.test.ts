import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assertLocalDatabase, readConfig, readDatabaseConfig } from '../apps/api/src/config.ts';
import { matchesAccessCode, matchesSecret } from '../apps/api/src/hosted-access.ts';
import { proxyApi } from '../apps/web/lib/server/api-gateway.ts';
import { createDemoClient, DemoApiError, WorkspaceStore } from '../apps/web/lib/demo-client.ts';

const secret = '1'.repeat(64),
  origin = 'https://atlaspay.example',
  api = 'https://atlaspay-api.up.railway.app';
const settings = {
  APP_MODE: 'demo',
  APP_DEPLOYMENT: 'hosted',
  WEB_ORIGIN: origin,
  DATABASE_URL: 'postgres://demo:fixture@postgres.railway.internal:5432/railway',
  API_PROXY_SECRET: secret,
  DEMO_ACCESS_CODE_HASH: createHash('sha256').update('fixture-invitation').digest('hex'),
};
test('hosted mode is explicit, exact-origin and credential-gated while local/operator database guards remain', () => {
  assert.equal(readConfig({}).hosted, false);
  assert.equal(readConfig({}).API_PORT, 3101);
  assert.throws(() => readConfig({ DATABASE_URL: settings.DATABASE_URL }));
  const config = readConfig({ ...settings, PORT: '8080' });
  assert.equal(config.hosted, true);
  assert.equal(config.API_PORT, 8080);
  assert.deepEqual([...config.allowedOrigins], [origin]);
  assert.throws(() => assertLocalDatabase(settings.DATABASE_URL));
  assert.equal(
    readDatabaseConfig({ APP_DEPLOYMENT: 'hosted', DATABASE_URL: settings.DATABASE_URL }).hosted,
    true,
  );
  for (const override of [
    { APP_MODE: 'live' },
    { APP_DEPLOYMENT: 'wrong' },
    { WEB_ORIGIN: 'http://atlaspay.example' },
    { WEB_ORIGIN: 'https://atlaspay.example/path' },
    { API_PROXY_SECRET: '' },
    { DEMO_ACCESS_CODE_HASH: '' },
    { DATABASE_URL: 'https://private-canary.example/db' },
  ])
    assert.throws(
      () => readConfig({ ...settings, ...override }),
      (error) => error instanceof Error && !error.message.includes('private-canary'),
    );
  assert.throws(() => readConfig({ APP_DEPLOYMENT: 'hosted' }));
  assert.ok(matchesAccessCode('fixture-invitation', settings.DEMO_ACCESS_CODE_HASH));
  assert.equal(matchesAccessCode('wrong', settings.DEMO_ACCESS_CODE_HASH), false);
  assert.equal(matchesAccessCode('fixture-invitation', 'bad-hash'), false);
  assert.ok(matchesSecret(secret, secret));
  assert.equal(matchesSecret([secret], secret), false);
});
test('hosted gateway fixes its target, replaces spoofed proxy credentials and forwards only the owned cookie and CSRF', async () => {
  let calls = 0;
  const session = 'a'.repeat(64);
  const env = { ...settings, API_ORIGIN: api };
  const fetcher = (async (url: URL, init: RequestInit) => {
    calls++;
    assert.equal(String(url), `${api}/v1/workspace`);
    const h = new Headers(init.headers);
    assert.equal(h.get('x-atlaspay-proxy-secret'), secret);
    assert.equal(h.get('cookie'), `__Host-atlaspay_demo=${session}`);
    assert.equal(h.get('authorization'), null);
    assert.equal(h.get('x-forwarded-for'), null);
    assert.equal(h.get('x-csrf-token'), 'csrf-fixture');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    return new Response('{}', {
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': `__Host-atlaspay_demo=${session}; Path=/; Secure; HttpOnly; SameSite=Strict`,
        'X-Private-Canary': 'not-for-browser',
      },
    });
  }) as typeof fetch;
  const response = await proxyApi(
    new Request(`${origin}/api/v1/workspace`, {
      headers: {
        cookie: `account_auth=private-canary; __Host-atlaspay_demo=${session}; atlaspay_demo=${session}`,
        'x-atlaspay-proxy-secret': 'spoofed',
        'x-csrf-token': 'csrf-fixture',
        authorization: 'private-canary',
        'x-forwarded-for': 'spoofed',
      },
    }),
    ['v1', 'workspace'],
    env,
    fetcher,
  );
  assert.equal(response.status, 200);
  assert.equal(calls, 1);
  assert.equal(response.headers.get('x-private-canary'), null);
  assert.match(response.headers.get('set-cookie')!, /__Host-atlaspay_demo/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(await response.text(), /private-canary|111111/);
});
test('gateway rejects foreign origins, URL escapes, oversized bodies and unsafe hosted targets before networking', async () => {
  let calls = 0;
  const fetcher = (async () => {
    calls++;
    return Response.json({});
  }) as typeof fetch;
  const env = { ...settings, API_ORIGIN: api };
  assert.equal(
    (
      await proxyApi(
        new Request(`${origin}/api/v1/demo/sessions`, {
          method: 'POST',
          headers: { origin: 'https://other.example', 'Content-Type': 'application/json' },
          body: '{}',
        }),
        ['v1', 'demo', 'sessions'],
        env,
        fetcher,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await proxyApi(
        new Request('https://other.example/api/v1/workspace'),
        ['v1', 'workspace'],
        env,
        fetcher,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await proxyApi(
        new Request(`${origin}/api/v1/workspace`, { headers: { 'sec-fetch-site': 'cross-site' } }),
        ['v1', 'workspace'],
        env,
        fetcher,
      )
    ).status,
    403,
  );
  for (const path of [
    ['v1', '..', 'health'],
    ['https:', 'evil'],
    ['v1', 'a/b'],
    ['v1', '%2e%2e'],
  ])
    assert.equal(
      (await proxyApi(new Request(`${origin}/api/v1/workspace`), path, env, fetcher)).status,
      404,
    );
  const huge = new Request(`${origin}/api/v1/demo/sessions`, {
    method: 'POST',
    headers: { origin, 'Content-Type': 'application/json' },
    body: 'a'.repeat(8193),
  });
  assert.equal((await proxyApi(huge, ['v1', 'demo', 'sessions'], env, fetcher)).status, 413);
  for (const override of [
    { API_ORIGIN: 'http://public.example' },
    { API_ORIGIN: 'https://user:private@public.example' },
    { API_PROXY_SECRET: '' },
  ])
    assert.equal(
      (
        await proxyApi(
          new Request(`${origin}/api/v1/workspace`),
          ['v1', 'workspace'],
          { ...env, ...override },
          fetcher,
        )
      ).status,
      503,
    );
  assert.equal(calls, 0);
});
test('gateway failures and connection exceptions never expose backend credentials or queue retries', async () => {
  let calls = 0;
  const response = await proxyApi(
    new Request(`${origin}/api/health/ready`),
    ['health', 'ready'],
    { ...settings, API_ORIGIN: api },
    (async () => {
      calls++;
      throw Error(`private-canary ${secret}`);
    }) as typeof fetch,
  );
  assert.equal(response.status, 503);
  assert.equal(calls, 1);
  assert.doesNotMatch(await response.text(), /private-canary|111111/);
  let target = '';
  await proxyApi(
    new Request('http://localhost:3100/api/health/ready'),
    ['health', 'ready'],
    { API_ORIGIN: '' },
    (async (url) => {
      target = String(url);
      return Response.json({});
    }) as typeof fetch,
  );
  assert.equal(target, 'http://127.0.0.1:3101/health/ready');
});
test('gateway preserves bodyless logout when Next supplies an empty DELETE stream', async () => {
  let calls = 0;
  const request = new Request(`${origin}/api/v1/demo/session`, {
    method: 'DELETE',
    headers: { origin, 'x-csrf-token': 'fixture-csrf' },
    body: new ReadableStream({
      start(controller) {
        controller.close();
      },
    }),
    duplex: 'half',
  } as RequestInit);
  const response = await proxyApi(
    request,
    ['v1', 'demo', 'session'],
    { ...settings, API_ORIGIN: api },
    (async (_url, init) => {
      calls++;
      assert.equal(init?.body, undefined);
      assert.equal(new Headers(init?.headers).get('content-type'), null);
      assert.equal(new Headers(init?.headers).get('x-csrf-token'), 'fixture-csrf');
      return Response.json({ signedOut: true });
    }) as typeof fetch,
  );
  assert.equal(response.status, 200);
  assert.equal(calls, 1);
});
test('invitation is sent only on explicit entry, cleared from store state and can be corrected without a reconnect loop', async () => {
  let body: unknown;
  const client = createDemoClient((async (_url, init) => {
    body = JSON.parse(init!.body as string);
    return Response.json({ error: { code: 'DEMO_ACCESS_REQUIRED' } }, { status: 403 });
  }) as typeof fetch);
  await assert.rejects(
    client.enter(new AbortController().signal, 'private-invite'),
    /valid demo access code/,
  );
  assert.deepEqual(body, { accessCode: 'private-invite' });
  let entries = 0;
  const store = new WorkspaceStore({
    enter: async (_signal, code) => {
      entries++;
      assert.equal(code, 'corrected-invite');
      throw new DemoApiError('DEMO_ACCESS_REQUIRED', 403);
    },
    load: async () => {
      throw Error('should not load');
    },
    leave: async () => ({}),
  });
  await store.refresh(true, 'corrected-invite');
  assert.equal(store.getSnapshot().phase, 'entry');
  assert.doesNotMatch(JSON.stringify(store.getSnapshot()), /corrected-invite/);
  await store.refresh(true, 'corrected-invite');
  assert.equal(entries, 2);
});
