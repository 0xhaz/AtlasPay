// Server route only. Never import into a client component: the proxy credential
// belongs exclusively to the Vercel -> Railway connection.
function settings(env: NodeJS.ProcessEnv) {
  const hosted = env.APP_DEPLOYMENT === 'hosted';
  if (env.APP_DEPLOYMENT && !['hosted', 'local'].includes(env.APP_DEPLOYMENT))
    throw Error('GATEWAY_CONFIG');
  const port = env.API_PORT ?? '3101';
  if (!/^\d+$/.test(port)) throw Error('GATEWAY_CONFIG');
  const api = new URL(env.API_ORIGIN || `http://127.0.0.1:${port}`);
  if (api.username || api.password || api.pathname !== '/' || api.search || api.hash)
    throw Error('GATEWAY_CONFIG');
  if (hosted) {
    if (
      api.protocol !== 'https:' ||
      ['localhost', '127.0.0.1'].includes(api.hostname) ||
      !/^[a-f0-9]{64}$/.test(env.API_PROXY_SECRET ?? '')
    )
      throw Error('GATEWAY_CONFIG');
  } else if (
    !['localhost', '127.0.0.1'].includes(api.hostname) ||
    !['http:', 'https:'].includes(api.protocol)
  )
    throw Error('GATEWAY_CONFIG');
  const web = new URL(env.WEB_ORIGIN ?? 'http://localhost:3100');
  if (
    web.pathname !== '/' ||
    web.search ||
    web.hash ||
    web.username ||
    web.password ||
    (hosted && (web.protocol !== 'https:' || !env.WEB_ORIGIN))
  )
    throw Error('GATEWAY_CONFIG');
  const origins = new Set([web.origin]);
  if (!hosted) {
    const alias = new URL(web);
    alias.hostname = web.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
    origins.add(alias.origin);
  }
  return { hosted, api, origins, secret: env.API_PROXY_SECRET };
}
const failure = (status: number, code: string) =>
  Response.json(
    { error: { code, message: 'The demo service is unavailable for this request.' } },
    { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
  );
export async function proxyApi(
  request: Request,
  path: string[],
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
) {
  let config: ReturnType<typeof settings>;
  try {
    config = settings(env);
  } catch {
    return failure(503, 'GATEWAY_NOT_CONFIGURED');
  }
  if (
    !path.length ||
    !['v1', 'health'].includes(path[0]) ||
    path.some((part) => !/^[A-Za-z0-9:_-]{1,160}$/.test(part))
  )
    return failure(404, 'NOT_FOUND');
  if (!['GET', 'HEAD', 'POST', 'DELETE'].includes(request.method))
    return failure(405, 'METHOD_NOT_ALLOWED');
  const incoming = new URL(request.url);
  if (incoming.search) return failure(400, 'INVALID_REQUEST');
  if (config.hosted && !config.origins.has(incoming.origin))
    return failure(403, 'APP_ORIGIN_REQUIRED');
  const mutation = !['GET', 'HEAD'].includes(request.method);
  if (mutation && !config.origins.has(request.headers.get('origin') ?? ''))
    return failure(403, 'APP_ORIGIN_REQUIRED');
  if (config.hosted && request.headers.get('sec-fetch-site') === 'cross-site')
    return failure(403, 'APP_ORIGIN_REQUIRED');
  const headers = new Headers({ Accept: 'application/json' });
  const origin = request.headers.get('origin');
  if (origin) headers.set('Origin', origin);
  const csrf = request.headers.get('x-csrf-token');
  if (csrf) headers.set('X-CSRF-Token', csrf);
  const cookieName = config.hosted ? '__Host-atlaspay_demo' : 'atlaspay_demo';
  const cookie = request.headers
    .get('cookie')
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => new RegExp(`^${cookieName}=[a-f0-9]{64}$`).test(part));
  if (cookie) headers.set('Cookie', cookie);
  if (config.hosted) headers.set('X-AtlasPay-Proxy-Secret', config.secret!);
  let body: Uint8Array | undefined;
  if (request.body) {
    if (!mutation) return failure(400, 'INVALID_REQUEST');
    const type = request.headers.get('content-type')?.split(';')[0].trim();
    const reader = request.body.getReader(),
      chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 8192) {
          await reader.cancel();
          return failure(413, 'INVALID_REQUEST');
        }
        chunks.push(value);
      }
    } catch {
      return failure(400, 'INVALID_REQUEST');
    }
    // Next may expose an empty stream for DELETE even when the caller sent no
    // body. Do not invent a JSON body/header that Fastify would reject.
    if (size > 0) {
      if (type !== 'application/json') return failure(415, 'INVALID_REQUEST');
      body = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.byteLength;
      }
      headers.set('Content-Type', 'application/json');
    }
  }
  try {
    const response = await fetcher(new URL(`/${path.join('/')}`, config.api), {
      method: request.method,
      headers,
      body: body as BodyInit | undefined,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(55000)]),
    });
    const outgoing = new Headers({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    const type = response.headers.get('content-type');
    if (type) outgoing.set('Content-Type', type);
    const retry = response.headers.get('retry-after');
    if (retry) outgoing.set('Retry-After', retry);
    for (const value of response.headers.getSetCookie())
      if (value.startsWith(`${cookieName}=`)) outgoing.append('Set-Cookie', value);
    return new Response(request.method === 'HEAD' ? null : response.body, {
      status: response.status,
      headers: outgoing,
    });
  } catch {
    return failure(503, 'SERVICE_UNAVAILABLE');
  }
}
