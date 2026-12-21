import { z } from 'zod';

export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  const config = z
    .object({
      APP_MODE: z.literal('demo').default('demo'),
      API_PORT: z.coerce.number().int().min(1024).max(65535).default(3101),
      WEB_ORIGIN: z.string().url().default('http://localhost:3100'),
      DATABASE_URL: z
        .string()
        .default('postgresql://atlaspay:atlaspay_local_only@127.0.0.1:54347/atlaspay_demo'),
    })
    .parse(env);
  assertLocalDatabase(config.DATABASE_URL);
  const origin = new URL(config.WEB_ORIGIN);
  if (
    !['localhost', '127.0.0.1'].includes(origin.hostname) ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password
  ) {
    throw new Error(
      'This foundation supports a loopback WEB_ORIGIN only; hosted session pairing is not implemented.',
    );
  }
  const localOrigins = new Set([origin.origin]);
  const alias = new URL(origin);
  alias.hostname = origin.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  localOrigins.add(alias.origin);
  return { ...config, WEB_ORIGIN: origin.origin, localOrigins };
}

export function assertLocalDatabase(url: string) {
  const parsed = new URL(url);
  if (
    !['postgres:', 'postgresql:'].includes(parsed.protocol) ||
    !['localhost', '127.0.0.1'].includes(parsed.hostname) ||
    parsed.pathname !== '/atlaspay_demo'
  ) {
    throw new Error('Database operations are restricted to localhost/atlaspay_demo.');
  }
}
