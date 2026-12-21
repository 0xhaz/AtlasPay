import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import {
  privateCheckRequestSchema,
  privateCheckSchema,
  privacyStateSchema,
  type PrivateCheck,
} from '../../../packages/contracts/privacy.ts';
import type { Scope } from '../../../packages/contracts/core.ts';
import { digest } from '../../../packages/domain/quotes.ts';
import { withGeneration, DomainError, type Context } from './financial-store.ts';
import type { PrivateAdapter } from './private-adapter.ts';
import { T3Failure, validateT3Verdict } from './t3-policy.ts';
const buckets = (scope: Scope, adapter: PrivateAdapter) => {
  const prefix = adapter.origin === 'test_double' ? `test:${process.pid}:` : 'live:';
  return [`${prefix}${adapter.identityRef}`, `${prefix}${scope.sessionId}`];
};
export async function latestPrivateCheck(context: Context) {
  const r = await context.client.query(
    'SELECT payload FROM private_check_runs WHERE session_id=$1 AND generation=$2 ORDER BY created_at DESC,id DESC LIMIT 1',
    [context.scope.sessionId, context.scope.generation],
  );
  return r.rowCount ? privateCheckSchema.parse(r.rows[0].payload) : null;
}
export async function privacyState(context: Context, adapter: PrivateAdapter | null) {
  const interrupted = await latestPrivateCheck(context);
  if (interrupted?.status === 'RUNNING' && Date.now() - Date.parse(interrupted.createdAt) > 30000) {
    const stopped = privateCheckSchema.parse({
      ...interrupted,
      status: 'UNAVAILABLE',
      completedAt: new Date().toISOString(),
      errorCode: 'T3_INTERRUPTED',
    });
    await context.client.query(
      "UPDATE private_check_runs SET status='UNAVAILABLE',payload=$4 WHERE session_id=$1 AND generation=$2 AND id=$3 AND status='RUNNING'",
      [context.scope.sessionId, context.scope.generation, stopped.id, stopped],
    );
  }
  let next: string | null = null;
  if (adapter) {
    const r = await context.client.query(
      "SELECT last_started_at+interval '61 seconds' AS next FROM private_check_usage WHERE bucket=$1",
      [buckets(context.scope, adapter)[0]],
    );
    next = r.rowCount ? r.rows[0].next.toISOString() : null;
  }
  return privacyStateSchema.parse({
    ...context.scope,
    provider: adapter
      ? adapter.origin === 'test_double'
        ? 'test_double'
        : 'configured'
      : 'not_configured',
    policyVersion: 'atlaspay-policy-1',
    synthetic: true,
    latest: await latestPrivateCheck(context),
    nextAvailableAt: next,
    sessionDailyLimit: 5,
    sharedDailyLimit: 12,
    serverTime: new Date().toISOString(),
  });
}
async function reserve(context: Context, adapter: PrivateAdapter) {
  const names = buckets(context.scope, adapter);
  await context.client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [names[0]]);
  // One deterministic order across sessions protects the shared demo principal.
  for (const bucket of names) {
    const old = await context.client.query(
      'SELECT bucket,day::text AS day,calls,last_started_at FROM private_check_usage WHERE bucket=$1 FOR UPDATE',
      [bucket],
    );
    const global = bucket === names[0],
      limit = global ? 12 : 5;
    const today = new Date().toISOString().slice(0, 10);
    if (old.rowCount) {
      const row = old.rows[0],
        day =
          typeof row.day === 'string' ? row.day.slice(0, 10) : row.day.toISOString().slice(0, 10);
      if (day === today && row.calls >= limit) throw new DomainError('PRIVATE_DAILY_LIMIT');
      if (global && Date.now() - row.last_started_at.getTime() < 61000)
        throw new DomainError('PRIVATE_CHECK_INTERVAL');
    }
    await context.client.query(
      "INSERT INTO private_check_usage(bucket,day,calls,last_started_at) VALUES($1,(clock_timestamp() AT TIME ZONE 'UTC')::date,1,clock_timestamp()) ON CONFLICT(bucket) DO UPDATE SET calls=CASE WHEN private_check_usage.day=EXCLUDED.day THEN private_check_usage.calls+1 ELSE 1 END,day=EXCLUDED.day,last_started_at=EXCLUDED.last_started_at",
      [bucket],
    );
  }
}
export async function runPrivateCheck(
  pool: Pool,
  scope: Scope,
  input: unknown,
  adapter: PrivateAdapter | null,
  parent: AbortSignal,
) {
  const request = privateCheckRequestSchema.parse(input);
  if (request.generation !== scope.generation) throw new DomainError('STALE_GENERATION');
  const prepared = await withGeneration(pool, scope, async (context) => {
    const old = await context.client.query(
      'SELECT payload,request_digest FROM private_check_runs WHERE session_id=$1 AND generation=$2 AND request_key=$3',
      [scope.sessionId, scope.generation, request.key],
    );
    if (old.rowCount) {
      if (old.rows[0].request_digest !== digest(request))
        throw new DomainError('IDEMPOTENCY_CONFLICT');
      return { run: privateCheckSchema.parse(old.rows[0].payload), execute: false };
    }
    if (adapter) await reserve(context, adapter);
    const now = new Date().toISOString();
    const run = privateCheckSchema.parse({
      ...scope,
      id: `private_${randomUUID()}`,
      status: adapter ? 'RUNNING' : 'UNAVAILABLE',
      origin: 'none',
      synthetic: true,
      createdAt: now,
      completedAt: adapter ? null : now,
      checkedAt: null,
      expiresAt: null,
      errorCode: adapter ? null : 'T3_NOT_CONFIGURED',
      predicates: null,
      evidence: null,
    });
    await context.client.query(
      'INSERT INTO private_check_runs(session_id,generation,id,request_key,request_digest,status,payload) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [scope.sessionId, scope.generation, run.id, request.key, digest(request), run.status, run],
    );
    return { run, execute: Boolean(adapter) };
  });
  if (!prepared.execute || !adapter) return prepared.run;
  let run: PrivateCheck = prepared.run;
  const controller = new AbortController(),
    cancel = () => controller.abort();
  parent.addEventListener('abort', cancel, { once: true });
  if (parent.aborted) cancel();
  const timer = setTimeout(cancel, 20000);
  try {
    if (controller.signal.aborted) throw new T3Failure('T3_CANCELLED');
    const cancelled = new Promise<never>((_resolve, reject) => {
      if (controller.signal.aborted) reject(new T3Failure('T3_CANCELLED'));
      else
        controller.signal.addEventListener('abort', () => reject(new T3Failure('T3_CANCELLED')), {
          once: true,
        });
    });
    const verdict = validateT3Verdict(
      await Promise.race([adapter.check(controller.signal), cancelled]),
      Math.floor(Date.now() / 1000),
    );
    const checkedAt = new Date(verdict.checked_at * 1000).toISOString(),
      expiresAt = new Date(verdict.expires_at * 1000).toISOString();
    run = privateCheckSchema.parse({
      ...run,
      status: verdict.eligible ? 'ALLOW' : 'DENY',
      origin: adapter.origin,
      completedAt: new Date().toISOString(),
      checkedAt,
      expiresAt,
      predicates: {
        adult: verdict.predicates.adult,
        kycCurrent: verdict.predicates.kyc_current,
        documentCurrent: verdict.predicates.document_current,
        residencySupported: verdict.predicates.residency_supported,
      },
      evidence: {
        id: `ev_${run.id}`,
        kind: adapter.origin === 't3_live' ? 'provider' : 'test_fixture',
        origin: adapter.origin === 't3_live' ? 't3_live' : 'simulation',
        reference: run.id,
        observedAt: checkedAt,
        expiresAt,
        fixtureVersion: adapter.origin === 'test_double' ? 'private-test-1' : null,
      },
    });
  } catch (e) {
    run = privateCheckSchema.parse({
      ...run,
      status: 'UNAVAILABLE',
      completedAt: new Date().toISOString(),
      errorCode: e instanceof T3Failure ? e.code : 'T3_UNAVAILABLE',
    });
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort', cancel);
  }
  await withGeneration(pool, scope, async (context) => {
    await context.client.query(
      "UPDATE private_check_runs SET status=$4,payload=$5 WHERE session_id=$1 AND generation=$2 AND id=$3 AND status='RUNNING'",
      [scope.sessionId, scope.generation, run.id, run.status, run],
    );
  });
  return run;
}
