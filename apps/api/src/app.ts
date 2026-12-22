import { createHash, randomBytes, randomUUID } from 'node:crypto';
import Fastify, { type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import type { Pool } from 'pg';
import { financialFixtureVersion } from '../../../packages/fixtures/financial.ts';
import {
  DomainError,
  initializeGeneration,
  readBalances,
  readDashboard,
  readScenarioCatalog,
  readWorkspace,
  withGeneration,
} from './financial-store.ts';
import { assistantConfig } from './assistant-config.ts';
import { anthropicAdapter, type AgentModelAdapter } from './assistant-model.ts';
import { assistantState, runAssistant } from './assistant-service.ts';
import { applyPreference } from './assistant-preferences.ts';
import { readConfig } from './config.ts';
import { matchesAccessCode, matchesSecret, reserveEntryBudget } from './hosted-access.ts';
import { privateAdapter, type PrivateAdapter } from './private-adapter.ts';
import { privacyState, runPrivateCheck } from './private-service.ts';
import { startSimulation, readSimulations, readSimulation } from './simulation-store.ts';
import { ZodError } from 'zod';
import { assessQr, confirmReview, readLatestReview } from './review-store.ts';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export async function buildApp(
  pool: Pool,
  options: {
    logger?: boolean;
    privateAdapter?: PrivateAdapter | null;
    modelAdapter?: AgentModelAdapter | null;
    assistantSettings?: ReturnType<typeof assistantConfig>;
    config?: ReturnType<typeof readConfig>;
  } = {},
) {
  const config = options.config ?? readConfig();
  const sessionName = config.hosted ? '__Host-atlaspay_demo' : 'atlaspay_demo';
  const aiConfig = options.assistantSettings ?? assistantConfig();
  const modelAdapter =
    options.modelAdapter === undefined ? anthropicAdapter(aiConfig) : options.modelAdapter;
  const privacyAdapter =
    options.privateAdapter === undefined ? privateAdapter() : options.privateAdapter;
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: 'info',
            redact: [
              'req.headers.cookie',
              'req.headers.authorization',
              'req.headers["x-csrf-token"]',
              'req.headers["x-atlaspay-proxy-secret"]',
              'req.body.accessCode',
              'res.headers["set-cookie"]',
            ],
          },
    bodyLimit: 8192,
    trustProxy: false,
  });
  await app.register(cookie);
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    const health =
      ['GET', 'HEAD'].includes(request.method) &&
      ['/health/live', '/health/ready'].includes(request.url);
    if (
      config.hosted &&
      !health &&
      !matchesSecret(request.headers['x-atlaspay-proxy-secret'], config.API_PROXY_SECRET!)
    )
      return reply.code(403).send({
        error: {
          code: 'PROXY_REQUIRED',
          message: 'Use the demo website to access this service.',
        },
      });
  });
  app.addHook('onClose', async () => {
    await pool.end();
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError)
      return reply
        .code(400)
        .send({ error: { code: 'INVALID_REQUEST', message: 'Check the submitted fields.' } });
    if (error instanceof DomainError) {
      const status =
        error.code === 'SESSION_REQUIRED'
          ? 401
          : ['AGENT_DAILY_LIMIT', 'PRIVATE_DAILY_LIMIT', 'PRIVATE_CHECK_INTERVAL'].includes(
                error.code,
              )
            ? 429
            : error.code === 'SIMULATION_NOT_FOUND'
              ? 404
              : [
                    'STALE_GENERATION',
                    'APPROVAL_USED',
                    'APPROVAL_REQUIRED',
                    'SCENARIO_MISMATCH',
                    'PAYMENT_ALREADY_TRACKED',
                    'AGENT_BUSY',
                    'AGENT_DAILY_LIMIT',
                    'CONTEXT_REQUIRED',
                    'CONTEXT_NOT_OWNED',
                    'PREFERENCE_REQUEST_UNSUPPORTED',
                    'PROPOSAL_UNAVAILABLE',
                    'PREFERENCE_VERSION_CHANGED',
                    'IDEMPOTENCY_CONFLICT',
                    'REVIEW_CHANGED',
                    'QUOTE_CHANGED',
                    'QUOTE_EXPIRED',
                    'PRIVATE_CHECK_STALE_OR_UNAVAILABLE',
                    'PRIVATE_CHECK_NOT_APPLICABLE',
                    'INSUFFICIENT_AVAILABLE_FUNDS',
                  ].includes(error.code)
                ? 409
                : 503;
      return reply.code(status).send({
        error: {
          code: error.code,
          message: 'Refresh the demo state before continuing.',
          requestId: request.id,
        },
      });
    }
    const failure = error as { code?: string; validation?: unknown };
    request.log.error(
      { code: failure.code ?? 'INTERNAL_ERROR', requestId: request.id },
      'Request failed',
    );
    reply.code(failure.validation ? 400 : 503).send({
      error: {
        code: failure.validation ? 'INVALID_REQUEST' : 'SERVICE_UNAVAILABLE',
        message: failure.validation
          ? 'Check the request and try again.'
          : 'The demo service is unavailable. Try reconnecting shortly.',
        requestId: request.id,
      },
    });
  });

  async function ownedSession(request: FastifyRequest) {
    const token = request.cookies[sessionName];
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const result = await pool.query(
      'SELECT s.id, s.csrf_token, s.expires_at, d.generation FROM demo_sessions s JOIN demo_snapshots d ON d.session_id=s.id WHERE s.token_hash=$1 AND s.expires_at>now()',
      [hash(token)],
    );
    return result.rows[0] as
      { id: string; csrf_token: string; expires_at: Date; generation: number } | undefined;
  }
  const sessionView = (session: NonNullable<Awaited<ReturnType<typeof ownedSession>>>) => ({
    id: session.id,
    csrfToken: session.csrf_token,
    expiresAt: session.expires_at.toISOString(),
    generation: session.generation,
  });

  app.get('/health/live', async () => ({ status: 'ok', environment: 'simulation' }));
  app.get('/health/ready', async () => {
    await pool
      .query('SELECT 1 FROM financial_fixture_templates WHERE version=$1', [
        financialFixtureVersion,
      ])
      .then((result) => {
        if (!result.rowCount) throw new Error('Demo fixtures are not seeded');
      });
    return {
      status: 'ready',
      database: 'connected',
      ai: modelAdapter ? 'configured' : 'not_configured',
      t3: privacyAdapter ? 'configured' : 'not_configured',
      financialEnvironment: 'simulation',
    };
  });
  app.get('/v1/demo/session', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session)
      return reply.code(401).send({
        error: { code: 'SESSION_REQUIRED', message: 'Enter the demo to continue.' },
      });
    return sessionView(session);
  });
  app.post(
    '/v1/demo/sessions',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: { accessCode: { type: 'string', maxLength: 128 } },
        },
      },
    },
    async (request, reply) => {
      if (
        !config.allowedOrigins.has(request.headers.origin ?? '') ||
        (!config.hosted && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.ip))
      ) {
        return reply.code(403).send({
          error: {
            code: config.hosted ? 'APP_ORIGIN_REQUIRED' : 'LOCAL_ORIGIN_REQUIRED',
            message: 'Demo entry is restricted to the configured app origin.',
          },
        });
      }
      if (config.hosted && !(await reserveEntryBudget(pool, 'minute')))
        return reply.code(429).send({
          error: { code: 'DEMO_ENTRY_LIMIT', message: 'Demo entry is busy. Try again later.' },
        });
      const existing = await ownedSession(request);
      if (existing) return sessionView(existing);
      if (
        config.hosted &&
        !matchesAccessCode(
          (request.body as { accessCode?: string } | undefined)?.accessCode,
          config.DEMO_ACCESS_CODE_HASH!,
        )
      )
        return reply.code(403).send({
          error: { code: 'DEMO_ACCESS_REQUIRED', message: 'Enter the demo access code.' },
        });
      const id = randomUUID(),
        token = randomBytes(32).toString('hex'),
        csrf = randomBytes(32).toString('hex');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        if (config.hosted && !(await reserveEntryBudget(client, 'day'))) {
          await client.query('ROLLBACK');
          return reply.code(429).send({
            error: {
              code: 'DEMO_ENTRY_LIMIT',
              message: 'The daily demo entry limit has been reached.',
            },
          });
        }
        const session = await client.query(
          "INSERT INTO demo_sessions(id,token_hash,csrf_token,expires_at) VALUES($1,$2,$3,now()+interval '60 minutes') RETURNING expires_at",
          [id, hash(token), csrf],
        );
        const snapshot = await client.query(
          'INSERT INTO demo_snapshots(session_id,fixture_version,snapshot) SELECT $1,version,snapshot FROM fixture_templates WHERE version=$2 RETURNING generation',
          [id, financialFixtureVersion],
        );
        if (!snapshot.rowCount) throw new Error('Seed fixtures before demo entry');
        await initializeGeneration(client, {
          sessionId: id,
          generation: 1,
          environment: 'simulation',
        });
        await client.query('COMMIT');
        reply.setCookie(sessionName, token, {
          path: '/',
          httpOnly: true,
          sameSite: 'strict',
          secure: new URL(config.WEB_ORIGIN).protocol === 'https:',
          maxAge: 3600,
        });
        return reply.code(201).send({
          id,
          csrfToken: csrf,
          expiresAt: session.rows[0].expires_at.toISOString(),
          generation: 1,
        });
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  );
  app.delete('/v1/demo/session', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session)
      return reply
        .code(401)
        .send({ error: { code: 'SESSION_REQUIRED', message: 'Session expired.' } });
    if (
      !config.allowedOrigins.has(request.headers.origin ?? '') ||
      request.headers['x-csrf-token'] !== session.csrf_token
    ) {
      return reply
        .code(403)
        .send({ error: { code: 'CSRF_REJECTED', message: 'Refresh the app before signing out.' } });
    }
    await pool.query('DELETE FROM demo_sessions WHERE id=$1', [session.id]);
    reply.clearCookie(sessionName, {
      path: '/',
      secure: config.hosted,
      httpOnly: true,
      sameSite: 'strict',
    });
    return { signedOut: true };
  });
  app.get('/v1/dashboard', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session)
      return reply.code(401).send({
        error: { code: 'SESSION_REQUIRED', message: 'Enter the demo to continue.' },
      });
    return readDashboard(pool, {
      sessionId: session.id,
      generation: session.generation,
      environment: 'simulation',
    });
  });
  app.get('/v1/balances', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session)
      return reply.code(401).send({
        error: { code: 'SESSION_REQUIRED', message: 'Enter the demo to continue.' },
      });
    return withGeneration(
      pool,
      { sessionId: session.id, generation: session.generation, environment: 'simulation' },
      readBalances,
    );
  });
  app.get('/v1/workspace', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session)
      return reply.code(401).send({
        error: { code: 'SESSION_REQUIRED', message: 'Enter the demo to continue.' },
      });
    return withGeneration(
      pool,
      { sessionId: session.id, generation: session.generation, environment: 'simulation' },
      readWorkspace,
    );
  });
  app.get('/v1/privacy', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session) return reply.code(401).send({ error: { code: 'SESSION_REQUIRED' } });
    return withGeneration(
      pool,
      { sessionId: session.id, generation: session.generation, environment: 'simulation' },
      (context) => privacyState(context, privacyAdapter),
    );
  });
  app.post('/v1/privacy/check', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session) return reply.code(401).send({ error: { code: 'SESSION_REQUIRED' } });
    if (
      !config.allowedOrigins.has(request.headers.origin ?? '') ||
      request.headers['x-csrf-token'] !== session.csrf_token
    )
      return reply.code(403).send({ error: { code: 'CSRF_REJECTED' } });
    const abort = new AbortController();
    const close = () => {
      if (!reply.raw.writableEnded) abort.abort();
    };
    reply.raw.once('close', close);
    try {
      return await runPrivateCheck(
        pool,
        { sessionId: session.id, generation: session.generation, environment: 'simulation' },
        request.body,
        privacyAdapter,
        abort.signal,
      );
    } finally {
      reply.raw.removeListener('close', close);
    }
  });
  app.get('/v1/demo/scenarios', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session)
      return reply.code(401).send({
        error: { code: 'SESSION_REQUIRED', message: 'Enter the demo to continue.' },
      });
    return withGeneration(
      pool,
      { sessionId: session.id, generation: session.generation, environment: 'simulation' },
      readScenarioCatalog,
    );
  });
  app.get('/v1/reviews/latest', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session) return reply.code(401).send({ error: { code: 'SESSION_REQUIRED' } });
    return withGeneration(
      pool,
      { sessionId: session.id, generation: session.generation, environment: 'simulation' },
      readLatestReview,
    );
  });
  for (const [url, action] of [
    ['/v1/reviews', assessQr],
    ['/v1/reviews/confirm', confirmReview],
    ['/v1/simulations/scenarios', startSimulation],
    ['/v1/preferences/apply', applyPreference],
  ] as const) {
    app.post(url, async (request, reply) => {
      const session = await ownedSession(request);
      if (!session) return reply.code(401).send({ error: { code: 'SESSION_REQUIRED' } });
      if (
        !config.allowedOrigins.has(request.headers.origin ?? '') ||
        request.headers['x-csrf-token'] !== session.csrf_token
      )
        return reply.code(403).send({ error: { code: 'CSRF_REJECTED' } });
      return withGeneration(
        pool,
        { sessionId: session.id, generation: session.generation, environment: 'simulation' },
        async (context) => {
          return (await action(context, request.body)) as unknown;
        },
      );
    });
  }
  app.get('/v1/simulations', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session) return reply.code(401).send({ error: { code: 'SESSION_REQUIRED' } });
    return withGeneration(
      pool,
      { sessionId: session.id, generation: session.generation, environment: 'simulation' },
      readSimulations,
    );
  });
  app.get<{ Params: { id: string } }>('/v1/simulations/:id', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session) return reply.code(401).send({ error: { code: 'SESSION_REQUIRED' } });
    return withGeneration(
      pool,
      { sessionId: session.id, generation: session.generation, environment: 'simulation' },
      (context) => readSimulation(context, request.params.id),
    );
  });
  app.get('/v1/assistant', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session) return reply.code(401).send({ error: { code: 'SESSION_REQUIRED' } });
    return withGeneration(
      pool,
      { sessionId: session.id, generation: session.generation, environment: 'simulation' },
      (context) => assistantState(context, modelAdapter, aiConfig),
    );
  });
  app.post('/v1/assistant/runs', async (request, reply) => {
    const session = await ownedSession(request);
    if (!session) return reply.code(401).send({ error: { code: 'SESSION_REQUIRED' } });
    if (
      !config.allowedOrigins.has(request.headers.origin ?? '') ||
      request.headers['x-csrf-token'] !== session.csrf_token
    )
      return reply.code(403).send({ error: { code: 'CSRF_REJECTED' } });
    const abort = new AbortController(),
      cancel = () => {
        if (!reply.raw.writableEnded) abort.abort();
      };
    reply.raw.once('close', cancel);
    try {
      return await runAssistant(
        pool,
        { sessionId: session.id, generation: session.generation, environment: 'simulation' },
        request.body,
        modelAdapter,
        abort.signal,
        aiConfig,
      );
    } finally {
      reply.raw.off('close', cancel);
    }
  });
  return app;
}
