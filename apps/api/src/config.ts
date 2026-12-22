import { z } from 'zod';

export function readDatabaseConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.APP_MODE && env.APP_MODE !== 'demo')
    throw new Error('Only synthetic demo mode is supported.');
  if (env.APP_DEPLOYMENT && !['local', 'hosted'].includes(env.APP_DEPLOYMENT))
    throw new Error('Invalid deployment mode.');
  const hosted = env.APP_DEPLOYMENT === 'hosted';
  const DATABASE_URL =
    env.DATABASE_URL ?? 'postgresql://atlaspay:atlaspay_local_only@127.0.0.1:54347/atlaspay_demo';
  if (!hosted) assertLocalDatabase(DATABASE_URL);
  else {
    let database: URL;
    try {
      database = new URL(DATABASE_URL);
    } catch {
      throw new Error('Invalid hosted database configuration.');
    }
    if (
      !env.DATABASE_URL ||
      !['postgres:', 'postgresql:'].includes(database.protocol) ||
      !database.hostname ||
      database.pathname.length < 2 ||
      !database.username ||
      !database.password ||
      database.hash
    )
      throw new Error('Hosted demo requires an explicit PostgreSQL connection.');
  }
  return { DATABASE_URL, hosted };
}

export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  const config = z
    .object({
      APP_MODE: z.literal('demo').default('demo'),
      APP_DEPLOYMENT: z.enum(['local', 'hosted']).default('local'),
      API_PORT: z.coerce.number().int().min(1024).max(65535).default(3101),
      PORT: z.coerce.number().int().min(1024).max(65535).optional(),
      WEB_ORIGIN: z.string().url().default('http://localhost:3100'),
      DATABASE_URL: z
        .string()
        .default('postgresql://atlaspay:atlaspay_local_only@127.0.0.1:54347/atlaspay_demo'),
      API_PROXY_SECRET: z.string().optional(),
      DEMO_ACCESS_CODE_HASH: z.string().optional(),
    })
    .safeParse(env);
  if (!config.success)
    throw new Error(
      'Invalid demo server configuration. Check the configured variable names and values.',
    );
  const values = config.data;
  const hosted = values.APP_DEPLOYMENT === 'hosted';
  readDatabaseConfig(env);
  if (hosted) {
    if (
      !/^[a-f0-9]{64}$/.test(values.API_PROXY_SECRET ?? '') ||
      !/^[a-f0-9]{64}$/.test(values.DEMO_ACCESS_CODE_HASH ?? '')
    )
      throw new Error(
        'Hosted demo requires API_PROXY_SECRET and DEMO_ACCESS_CODE_HASH (64 lowercase hex characters each).',
      );
    if (!env.DATABASE_URL || !env.WEB_ORIGIN)
      throw new Error('Hosted demo requires explicit database and web origin settings.');
  }
  const origin = new URL(values.WEB_ORIGIN);
  if (
    (!hosted && !['localhost', '127.0.0.1'].includes(origin.hostname)) ||
    (hosted &&
      (origin.protocol !== 'https:' || ['localhost', '127.0.0.1'].includes(origin.hostname))) ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password
  ) {
    throw new Error(
      'Set a loopback WEB_ORIGIN for local mode or one exact HTTPS origin for hosted mode.',
    );
  }
  const allowedOrigins = new Set([origin.origin]);
  if (!hosted) {
    const alias = new URL(origin);
    alias.hostname = origin.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
    allowedOrigins.add(alias.origin);
  }
  return {
    ...values,
    API_PORT: hosted ? (values.PORT ?? values.API_PORT) : values.API_PORT,
    WEB_ORIGIN: origin.origin,
    allowedOrigins,
    hosted,
  };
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
