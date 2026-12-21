import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../../apps/api/src/app.ts';
import { createPool } from '../../apps/api/src/db.ts';
import { withGeneration, readBalances, resetSession } from '../../apps/api/src/financial-store.ts';
import { runPrivateCheck } from '../../apps/api/src/private-service.ts';
import { assistantSnapshot } from '../../apps/api/src/assistant-facts.ts';
import { T3Failure } from '../../apps/api/src/t3-policy.ts';
import type { PrivateAdapter, PrivateVerdict } from '../../apps/api/src/private-adapter.ts';
import { simulationPersona } from '../../packages/test-support/simulator.ts';
import { privateCheckSchema, privacyStateSchema } from '../../packages/contracts/privacy.ts';
import { simulationDetailSchema } from '../../packages/contracts/simulation.ts';
import { assistantRunSchema } from '../../packages/contracts/assistant.ts';
import { testModel } from '../../packages/test-support/assistant-model.ts';
import { advanceClock } from '../../apps/api/src/financial-store.ts';
import { processSimulatorBatch } from '../../apps/worker/src/processor.ts';

function verdict(eligible = true): PrivateVerdict {
  const now = Math.floor(Date.now() / 1000);
  return {
    policy_version: 'atlaspay-policy-1',
    provenance: 'SYNTHETIC_SELF_ATTESTED',
    purpose: 'travel-readiness',
    eligible,
    predicates: {
      adult: true,
      kyc_current: eligible,
      document_current: true,
      residency_supported: true,
    },
    checked_at: now,
    expires_at: now + 60,
  };
}
test('private policy integrates scoped saved observations without granting financial authority', async (t) => {
  const pool = createPool(),
    ids: string[] = [],
    prefix = `test:${process.pid}:`;
  let calls = 0;
  let current: PrivateAdapter['check'] = async () => verdict();
  const adapter: PrivateAdapter = {
    origin: 'test_double',
    identityRef: `privacy_${randomUUID()}`,
    check: (signal) => {
      calls++;
      return current(signal);
    },
  };
  const app = await buildApp(pool, {
    logger: false,
    privateAdapter: adapter,
    modelAdapter: testModel(),
  });
  t.after(async () => {
    for (const id of ids) await pool.query('DELETE FROM demo_sessions WHERE id=$1', [id]);
    await pool.query('DELETE FROM private_check_usage WHERE bucket LIKE $1', [`${prefix}%`]);
    await pool.query('DELETE FROM agent_daily_usage WHERE bucket LIKE $1', [`${prefix}%`]);
    await app.close();
  });
  async function persona() {
    const p = await simulationPersona(app);
    ids.push(p.session.id);
    return p;
  }
  function freshAdapter() {
    adapter.identityRef = `privacy_${randomUUID()}`;
    current = async () => verdict();
  }
  const input = (extra: object = {}) => ({
    key: randomUUID(),
    acknowledgeSynthetic: true,
    ...extra,
  });
  async function ageInterval() {
    await pool.query(
      "UPDATE private_check_usage SET last_started_at=now()-interval '62 seconds' WHERE bucket=$1",
      [`${prefix}${adapter.identityRef}`],
    );
  }
  const saved = async (p: Awaited<ReturnType<typeof persona>>) =>
    privacyStateSchema.parse((await app.inject({ url: '/v1/privacy', cookies: p.cookies })).json());
  const snapshot = async (p: Awaited<ReturnType<typeof persona>>) =>
    withGeneration(pool, p.scope, (c) =>
      assistantSnapshot(c, {
        workflow: 'readiness',
        reviewRef: null,
        paymentRef: null,
        preferenceText: null,
      }),
    );

  await t.test(
    'auth, CSRF and closed consent validation precede provider calls; passive reads never invoke',
    async () => {
      freshAdapter();
      const p = await persona(),
        before = calls;
      assert.equal(
        (await app.inject({ method: 'POST', url: '/v1/privacy/check', payload: input() }))
          .statusCode,
        401,
      );
      assert.equal(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/privacy/check',
            cookies: p.cookies,
            payload: input(),
          })
        ).statusCode,
        403,
      );
      assert.equal(
        (await p.post('/v1/privacy/check', input({ acknowledgeSynthetic: false }))).statusCode,
        400,
      );
      assert.equal(
        (await p.post('/v1/privacy/check', input({ pii_did: 'foreign' }))).statusCode,
        400,
      );
      assert.equal((await saved(p)).latest, null);
      await snapshot(p);
      assert.equal(calls, before);
    },
  );
  await t.test(
    'a real adapter loop through an injected double is labeled, idempotent, session-isolated and read-only',
    async () => {
      freshAdapter();
      const p = await persona(),
        other = await persona(),
        body = input(),
        before = calls;
      const balances = await withGeneration(pool, p.scope, readBalances);
      const response = await p.post('/v1/privacy/check', body);
      assert.equal(response.statusCode, 200, response.body);
      const result = privateCheckSchema.parse(response.json());
      assert.equal(result.status, 'ALLOW');
      assert.equal(result.origin, 'test_double');
      assert.equal(result.evidence?.origin, 'simulation');
      assert.deepEqual((await p.post('/v1/privacy/check', body)).json(), result);
      assert.equal(calls, before + 1);
      assert.equal((await saved(other)).latest, null);
      assert.deepEqual(
        (await withGeneration(pool, p.scope, readBalances)).balances,
        balances.balances,
      );
      const facts = await snapshot(p);
      assert.equal(facts.facts.PRIVATE_READINESS.status, 'READY');
      assert.match(facts.facts.PRIVATE_READINESS.explanation, /test double/);
      const modelResponse = await p.post('/v1/assistant/runs', {
        key: randomUUID(),
        workflow: 'readiness',
        reviewRef: null,
        paymentRef: null,
        preferenceText: null,
      });
      assert.equal(modelResponse.statusCode, 200, modelResponse.body);
      const modelRun = assistantRunSchema.parse(modelResponse.json());
      assert.equal(modelRun.status, 'SUCCEEDED');
      assert.ok(modelRun.expiresAt <= result.expiresAt!);
      assert.ok(
        modelRun.report?.findings.some(
          (f) => f.code === 'PRIVATE_READINESS' && f.status === 'READY',
        ),
      );
      assert.equal(
        modelRun.facts.find((f) => f.id === 'PRIVATE_READINESS')?.evidence.origin,
        'simulation',
      );
      assert.doesNotMatch(JSON.stringify(result), /pii_did|apiKey|kyc_verified|residency_country/);
    },
  );
  await t.test(
    'simultaneous sessions serialize the shared-principal interval even when no usage row exists',
    async () => {
      freshAdapter();
      const a = await persona(),
        b = await persona(),
        before = calls;
      const results = await Promise.all([
        a.post('/v1/privacy/check', input()),
        b.post('/v1/privacy/check', input()),
      ]);
      assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 429]);
      assert.equal(calls, before + 1);
      assert.equal(
        results.find((r) => r.statusCode === 429)!.json().error.code,
        'PRIVATE_CHECK_INTERVAL',
      );
    },
  );
  await t.test(
    'semantic DENY differs from revoked access, credit exhaustion, stale and malformed provider output',
    async () => {
      freshAdapter();
      const p = await persona();
      const cases: [() => Promise<PrivateVerdict>, string, string | null][] = [
        [async () => verdict(false), 'DENY', null],
        [
          async () => {
            throw new T3Failure('T3_ACCESS_DENIED');
          },
          'UNAVAILABLE',
          'T3_ACCESS_DENIED',
        ],
        [
          async () => {
            throw new T3Failure('T3_CREDITS_UNAVAILABLE');
          },
          'UNAVAILABLE',
          'T3_CREDITS_UNAVAILABLE',
        ],
        [
          async () => {
            const v = verdict();
            return { ...v, checked_at: v.checked_at - 120, expires_at: v.expires_at - 120 };
          },
          'UNAVAILABLE',
          'T3_STALE_VERDICT',
        ],
        [
          async () => ({ ...verdict(), private_name: 'canary' }) as PrivateVerdict,
          'UNAVAILABLE',
          'T3_INVALID_VERDICT',
        ],
      ];
      for (const [respond, status, code] of cases) {
        current = respond;
        await ageInterval();
        const response = await p.post('/v1/privacy/check', input());
        assert.equal(response.statusCode, 200, response.body);
        assert.equal(response.json().status, status);
        assert.equal(response.json().errorCode, code);
        const facts = await snapshot(p);
        assert.equal(
          facts.facts.PRIVATE_READINESS.status,
          status === 'DENY' ? 'ACTION_REQUIRED' : 'UNKNOWN',
        );
        if (status === 'UNAVAILABLE') {
          assert.equal(response.json().evidence, null);
          assert.equal(response.json().predicates, null);
        }
      }
    },
  );
  await t.test(
    'daily budgets persist across generation reset and block calls before invoking',
    async () => {
      freshAdapter();
      const p = await persona(),
        before = calls;
      for (let i = 0; i < 5; i++) {
        await ageInterval();
        assert.equal((await p.post('/v1/privacy/check', input())).statusCode, 200);
      }
      await resetSession(pool, p.session.id, p.scope.generation);
      const refreshed = (await app.inject({ url: '/v1/workspace', cookies: p.cookies })).json();
      p.headers['x-csrf-token'] = refreshed.session.csrfToken;
      await ageInterval();
      const response = await p.post('/v1/privacy/check', { ...input(), generation: 2 });
      assert.equal(response.statusCode, 429, response.body);
      assert.equal(response.json().error.code, 'PRIVATE_DAILY_LIMIT');
      assert.equal(calls, before + 5);
      freshAdapter();
      const other = await persona();
      await pool.query(
        "INSERT INTO private_check_usage(bucket,day,calls,last_started_at) VALUES($1,(now() AT TIME ZONE 'UTC')::date,12,now()-interval '62 seconds')",
        [`${prefix}${adapter.identityRef}`],
      );
      assert.equal(
        (await other.post('/v1/privacy/check', input())).json().error.code,
        'PRIVATE_DAILY_LIMIT',
      );
    },
  );
  await t.test(
    'provider IO holds no session lock and a reset prevents publication into the new generation',
    async () => {
      freshAdapter();
      const p = await persona();
      let release!: (value: PrivateVerdict) => void, started!: () => void;
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      current = () => {
        started();
        return new Promise((resolve) => {
          release = resolve;
        });
      };
      const pending = runPrivateCheck(
        pool,
        p.scope,
        { generation: 1, ...input() },
        adapter,
        new AbortController().signal,
      );
      await ready;
      await resetSession(pool, p.session.id, 1);
      release(verdict());
      await assert.rejects(pending, /STALE_GENERATION/);
      assert.equal((await saved(p)).latest, null);
    },
  );
  await t.test(
    'cancellation settles locally even when a provider ignores the signal, and keeps quotas charged',
    async () => {
      freshAdapter();
      const p = await persona(),
        controller = new AbortController();
      let started!: () => void;
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      current = () => {
        started();
        return new Promise(() => {});
      };
      const pending = runPrivateCheck(
        pool,
        p.scope,
        { generation: 1, ...input() },
        adapter,
        controller.signal,
      );
      await ready;
      controller.abort();
      const result = await pending;
      assert.equal(result.status, 'UNAVAILABLE');
      assert.equal(result.errorCode, 'T3_CANCELLED');
      assert.equal(
        (await p.post('/v1/privacy/check', input())).json().error.code,
        'PRIVATE_CHECK_INTERVAL',
      );
    },
  );
  await t.test(
    'fresh scoped readiness binds to a reviewed simulation; a saved DENY never reserves funds',
    async () => {
      freshAdapter();
      const p = await persona(),
        other = await persona();
      current = async () => verdict(false);
      const checked = (await p.post('/v1/privacy/check', input())).json();
      const a = await p.prepare(),
        b = await other.prepare();
      assert.equal(
        (
          await other.post('/v1/simulations/scenarios', {
            reviewRef: b.review.id,
            scenarioId: 'S01',
            privateCheckRef: checked.id,
          })
        ).json().error.code,
        'PRIVATE_CHECK_STALE_OR_UNAVAILABLE',
      );
      const balances = await withGeneration(pool, p.scope, readBalances);
      const response = await p.post('/v1/simulations/scenarios', {
        reviewRef: a.review.id,
        scenarioId: 'S03',
        privateCheckRef: checked.id,
      });
      assert.equal(response.statusCode, 200, response.body);
      const detail = simulationDetailSchema.parse(response.json());
      assert.equal(detail.run.outcome, 'DENIED_NO_DEBIT');
      assert.equal(detail.run.policy, 'DENY_DOUBLE');
      assert.equal(detail.privateCheck?.origin, 'test_double');
      assert.equal(detail.privateCheck?.id, checked.id);
      assert.deepEqual(
        (await withGeneration(pool, p.scope, readBalances)).balances,
        balances.balances,
      );
    },
  );
  await t.test(
    'saved ALLOW cannot fabricate the denial scenario; a separate approved simulation settles only through fixture workers',
    async () => {
      freshAdapter();
      const p = await persona(),
        { review } = await p.prepare();
      const checked = (await p.post('/v1/privacy/check', input())).json();
      const before = calls;
      const body = { reviewRef: review.id, privateCheckRef: checked.id };
      assert.equal(
        (await p.post('/v1/simulations/scenarios', { ...body, scenarioId: 'S03' })).json().error
          .code,
        'SCENARIO_MISMATCH',
      );
      const response = await p.post('/v1/simulations/scenarios', { ...body, scenarioId: 'S01' });
      assert.equal(response.statusCode, 200, response.body);
      const started = simulationDetailSchema.parse(response.json());
      assert.equal(started.run.policy, 'ALLOW_DOUBLE');
      assert.equal(started.privateCheck?.id, checked.id);
      await advanceClock(pool, p.scope, 10, randomUUID());
      await processSimulatorBatch(pool);
      const detail = simulationDetailSchema.parse(
        (await app.inject({ url: `/v1/simulations/${started.run.id}`, cookies: p.cookies })).json(),
      );
      assert.equal(detail.run.outcome, 'PAID');
      assert.equal(detail.receipt?.provenance, 'ATLASPAY_SIMULATOR_NO_LIVE_FUNDS');
      assert.equal(calls, before);
    },
  );
  await t.test(
    'expired evidence becomes UNKNOWN for the assistant and cannot start a dependent simulation',
    async () => {
      freshAdapter();
      const p = await persona(),
        { review } = await p.prepare();
      const result = (await p.post('/v1/privacy/check', input())).json();
      const now = new Date(Date.now() - 120000),
        end = new Date(now.getTime() + 60000);
      const stale = {
        ...result,
        checkedAt: now.toISOString(),
        expiresAt: end.toISOString(),
        evidence: {
          ...result.evidence,
          observedAt: now.toISOString(),
          expiresAt: end.toISOString(),
        },
      };
      await pool.query('UPDATE private_check_runs SET payload=$3 WHERE session_id=$1 AND id=$2', [
        p.session.id,
        result.id,
        stale,
      ]);
      assert.equal((await snapshot(p)).facts.PRIVATE_READINESS.status, 'UNKNOWN');
      assert.equal(
        (
          await p.post('/v1/simulations/scenarios', {
            reviewRef: review.id,
            scenarioId: 'S01',
            privateCheckRef: result.id,
          })
        ).json().error.code,
        'PRIVATE_CHECK_STALE_OR_UNAVAILABLE',
      );
      assert.equal(
        (
          await pool.query('SELECT count(*) FROM payment_attempts WHERE session_id=$1', [
            p.session.id,
          ])
        ).rows[0].count,
        '0',
      );
    },
  );
});
test('an unconfigured private provider saves an unavailable observation without invented verdicts or usage', async (t) => {
  const pool = createPool(),
    app = await buildApp(pool, { logger: false, privateAdapter: null, modelAdapter: null });
  const p = await simulationPersona(app);
  t.after(async () => {
    await pool.query('DELETE FROM demo_sessions WHERE id=$1', [p.session.id]);
    await app.close();
  });
  const before = await pool.query('SELECT count(*) FROM private_check_usage');
  const response = await p.post('/v1/privacy/check', { acknowledgeSynthetic: true });
  assert.equal(response.statusCode, 200, response.body);
  const result = privateCheckSchema.parse(response.json());
  assert.equal(result.status, 'UNAVAILABLE');
  assert.equal(result.errorCode, 'T3_NOT_CONFIGURED');
  assert.equal(result.origin, 'none');
  assert.equal(result.evidence, null);
  assert.equal(result.predicates, null);
  assert.equal(
    (await pool.query('SELECT count(*) FROM private_check_usage')).rows[0].count,
    before.rows[0].count,
  );
});
