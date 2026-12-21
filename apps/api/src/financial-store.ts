import { privateAdapter } from './private-adapter.ts';
import { assistantConfig } from './assistant-config.ts';
import { randomUUID, randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  balancesResponseSchema,
  fundingAccountSchema,
  intentSchema,
  quantitySchema,
  scenariosResponseSchema,
  scopeSchema,
  type AssetId,
  type Scope,
} from '../../../packages/contracts/core.ts';
import { dashboardSchema, type Dashboard } from '../../../packages/contracts/index.ts';
import { workspaceSchema } from '../../../packages/contracts/workspace.ts';
import { assetOf, quantity, toDisplayMoney, unitsOf } from '../../../packages/domain/quantities.ts';
import { digest } from '../../../packages/domain/quotes.ts';
import {
  createFinancialFixtures,
  financialFixtureVersion,
  fundingSeeds,
  initialClock,
} from '../../../packages/fixtures/financial.ts';

export class DomainError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}
export type Context = { client: PoolClient; scope: Scope; clock: string; fixtureVersion: string };
export async function withGeneration<T>(
  pool: Pool,
  scope: Scope,
  action: (context: Context) => Promise<T>,
): Promise<T> {
  scopeSchema.parse(scope);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const session = await client.query(
      'SELECT id FROM demo_sessions WHERE id=$1 AND expires_at>now() FOR UPDATE',
      [scope.sessionId],
    );
    if (!session.rowCount) throw new DomainError('SESSION_REQUIRED');
    const current = await client.query(
      'SELECT generation FROM demo_snapshots WHERE session_id=$1',
      [scope.sessionId],
    );
    if (current.rows[0].generation !== scope.generation) throw new DomainError('STALE_GENERATION');
    await initializeGeneration(client, scope);
    const time = await client.query(
      'SELECT logical_time,fixture_version FROM financial_generations WHERE session_id=$1 AND generation=$2',
      [scope.sessionId, scope.generation],
    );
    const result = await action({
      client,
      scope,
      clock: time.rows[0].logical_time.toISOString(),
      fixtureVersion: time.rows[0].fixture_version,
    });
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function appendJournal(
  context: Context,
  input: {
    id: string;
    operation: string;
    asset: AssetId;
    evidence: string;
    postings: { account: string; units: bigint }[];
  },
) {
  if (
    input.postings.length < 2 ||
    input.postings.reduce((sum, posting) => sum + posting.units, 0n) !== 0n ||
    input.postings.some(
      (posting) =>
        posting.units === 0n || posting.units >= 10n ** 78n || posting.units <= -(10n ** 78n),
    )
  )
    throw new DomainError('UNBALANCED_JOURNAL');
  const { client, scope, clock } = context;
  await client.query(
    'INSERT INTO journal_entries(session_id,generation,id,asset_id,operation_ref,evidence_ref,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [
      scope.sessionId,
      scope.generation,
      input.id,
      input.asset,
      input.operation,
      input.evidence,
      clock,
    ],
  );
  for (const [ordinal, posting] of [...input.postings]
    .sort((a, b) => a.account.localeCompare(b.account))
    .entries()) {
    await client.query(
      'INSERT INTO journal_postings(session_id,generation,entry_ref,ordinal,account_ref,asset_id,units) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [
        scope.sessionId,
        scope.generation,
        input.id,
        ordinal,
        posting.account,
        input.asset,
        posting.units.toString(),
      ],
    );
  }
}

export async function initializeGeneration(client: PoolClient, scope: Scope) {
  const found = await client.query(
    'SELECT 1 FROM financial_generations WHERE session_id=$1 AND generation=$2',
    [scope.sessionId, scope.generation],
  );
  if (found.rowCount) return;
  const inserted = await client.query(
    'INSERT INTO financial_generations(session_id,generation,fixture_version,logical_time) SELECT $1,$2,version,$3 FROM financial_fixture_templates WHERE version=$4 RETURNING fixture_version',
    [scope.sessionId, scope.generation, initialClock, financialFixtureVersion],
  );
  if (!inserted.rowCount) throw new DomainError('FINANCIAL_SEED_REQUIRED');
  const context = { client, scope, clock: initialClock, fixtureVersion: financialFixtureVersion };
  const fixtures = createFinancialFixtures(scope);
  await client.query(
    "INSERT INTO demo_personas(session_id,generation,id,display_name,residence) VALUES($1,$2,'traveler_demo_01','Amina Demo','MY')",
    [scope.sessionId, scope.generation],
  );
  await client.query(
    'INSERT INTO trips(session_id,generation,id,persona_ref,payload) VALUES($1,$2,$3,$4,$5)',
    [scope.sessionId, scope.generation, fixtures.trip.id, fixtures.trip.personaRef, fixtures.trip],
  );
  for (const source of fundingSeeds) {
    fundingAccountSchema.parse({
      ...scope,
      id: source.id,
      type: source.type,
      assetId: source.assetId,
      name: source.name,
      maskedRef: source.maskedRef,
      fixtureVersion: financialFixtureVersion,
    });
    await client.query(
      'INSERT INTO funding_accounts(session_id,generation,id,asset_id,type,name,masked_ref) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [
        scope.sessionId,
        scope.generation,
        source.id,
        source.assetId,
        source.type,
        source.name,
        source.maskedRef,
      ],
    );
    for (const bucket of ['available', 'reserved', 'pending', 'recovery', 'clearing'])
      await client.query(
        'INSERT INTO ledger_accounts(session_id,generation,id,funding_ref,asset_id,bucket) VALUES($1,$2,$3,$4,$5,$6)',
        [
          scope.sessionId,
          scope.generation,
          `${source.id}:${bucket}`,
          source.id,
          source.assetId,
          bucket,
        ],
      );
    for (const [bucket, amount] of [
      ['available', source.opening],
      ['pending', source.pending],
    ])
      if (BigInt(amount) > 0n) {
        await appendJournal(context, {
          id: `entry_seed_${source.id}_${bucket}`,
          operation: `seed:${source.id}:${bucket}`,
          asset: source.assetId,
          evidence: `fixture:${financialFixtureVersion}`,
          postings: [
            { account: `${source.id}:${bucket}`, units: BigInt(amount) },
            { account: `${source.id}:clearing`, units: -BigInt(amount) },
          ],
        });
      }
  }
  await appendJournal(context, {
    id: 'entry_seed_reserved',
    operation: 'seed:reservation',
    asset: 'fixture:usdc',
    evidence: `fixture:${financialFixtureVersion}`,
    postings: [
      { account: 'source_wallet:available', units: -24000000n },
      { account: 'source_wallet:reserved', units: 24000000n },
    ],
  });
  await client.query(
    "INSERT INTO reservations(session_id,generation,id,funding_ref,asset_id,units,state,entry_ref) VALUES($1,$2,'reservation_fixture','source_wallet','fixture:usdc',24000000,'ACTIVE','entry_seed_reserved')",
    [scope.sessionId, scope.generation],
  );
  for (const assessment of fixtures.assessments)
    await client.query(
      'INSERT INTO merchant_assessments(session_id,generation,id,payload) VALUES($1,$2,$3,$4)',
      [scope.sessionId, scope.generation, assessment.id, assessment],
    );
  const intent = intentSchema.parse({
    ...scope,
    id: 'intent_fixture_cafe',
    assessmentRef: 'assessment_merchant',
    merchantAmount: fixtures.quotes[0].merchantAmount,
    version: 1,
    state: 'QUOTED',
    createdAt: initialClock,
  });
  await client.query(
    'INSERT INTO payment_intents(session_id,generation,id,assessment_ref,state,payload) VALUES($1,$2,$3,$4,$5,$6)',
    [scope.sessionId, scope.generation, intent.id, intent.assessmentRef, intent.state, intent],
  );
  for (const quote of fixtures.quotes)
    await client.query(
      'INSERT INTO route_quotes(session_id,generation,id,intent_ref,funding_ref,route_digest,expires_at,snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [
        scope.sessionId,
        scope.generation,
        quote.id,
        quote.intentRef,
        quote.sourceAccountRef,
        quote.routeDigest,
        quote.expiresAt,
        quote,
      ],
    );
  for (const definition of fixtures.definitions)
    await client.query(
      'INSERT INTO scenario_runs(session_id,generation,id,scenario_id,definition) VALUES($1,$2,$3,$4,$5)',
      [
        scope.sessionId,
        scope.generation,
        `run_fixture_${definition.id}`,
        definition.id,
        definition,
      ],
    );
}

export async function readBalances(context: Context) {
  const { client, scope, clock } = context;
  const rows = await client.query(
    'SELECT funding_ref,asset_id,bucket,trunc(units)::text AS units FROM balances WHERE session_id=$1 AND generation=$2 ORDER BY funding_ref,bucket',
    [scope.sessionId, scope.generation],
  );
  const grouped = new Map<string, { asset: AssetId; buckets: Record<string, bigint> }>();
  for (const row of rows.rows) {
    const group = grouped.get(row.funding_ref) ?? { asset: row.asset_id as AssetId, buckets: {} };
    group.buckets[row.bucket] = BigInt(row.units);
    grouped.set(row.funding_ref, group);
  }
  return balancesResponseSchema.parse({
    ...scope,
    fixtureVersion: context.fixtureVersion,
    logicalTime: clock,
    balances: [...grouped].map(([accountRef, { asset, buckets }]) => ({
      ...scope,
      accountRef,
      assetId: asset,
      confirmed: quantity(asset, buckets.available + buckets.reserved + buckets.recovery),
      available: quantity(asset, buckets.available),
      pending: quantity(asset, buckets.pending),
      reserved: quantity(asset, buckets.reserved),
      underRecovery: quantity(asset, buckets.recovery),
      observedAt: clock,
      fixtureVersion: context.fixtureVersion,
    })),
  });
}
export async function readDashboard(pool: Pool, scope: Scope): Promise<Dashboard> {
  return withGeneration(pool, scope, async (context) => {
    const result = await context.client.query(
      'SELECT snapshot FROM demo_snapshots WHERE session_id=$1 AND generation=$2',
      [scope.sessionId, scope.generation],
    );
    const dashboard = dashboardSchema.parse(result.rows[0].snapshot);
    const response = await readBalances(context);
    const wallet = response.balances.find((balance) => balance.accountRef === 'source_wallet')!;
    const bank = response.balances.find((balance) => balance.accountRef === 'source_bank')!;
    dashboard.fixtureVersion = context.fixtureVersion;
    dashboard.observedAt = context.clock;
    dashboard.integrations.ai = assistantConfig().ANTHROPIC_API_KEY
      ? 'configured'
      : 'not_configured';
    dashboard.integrations.t3 = privateAdapter() ? 'configured' : 'not_configured';
    dashboard.wallet = {
      assetId: wallet.assetId,
      available: toDisplayMoney(wallet.available),
      reserved: toDisplayMoney(wallet.reserved),
      pending: toDisplayMoney(bank.pending),
      underRecovery: toDisplayMoney(wallet.underRecovery),
    };
    dashboard.sources = dashboard.sources.map((source) => ({
      ...source,
      balance: toDisplayMoney(
        response.balances.find((balance) => balance.accountRef === source.id)!.confirmed,
      ),
    }));
    return dashboardSchema.parse(dashboard);
  });
}
export async function readScenarioCatalog(context: Context) {
  const { client, scope, clock } = context;
  const definitions = await client.query(
    'SELECT definition FROM scenario_runs WHERE session_id=$1 AND generation=$2 AND is_definition ORDER BY scenario_id',
    [scope.sessionId, scope.generation],
  );
  const quotes = await client.query(
    'SELECT snapshot FROM route_quotes WHERE session_id=$1 AND generation=$2 ORDER BY id',
    [scope.sessionId, scope.generation],
  );
  return scenariosResponseSchema.parse({
    ...scope,
    fixtureVersion: context.fixtureVersion,
    logicalTime: clock,
    executionImplemented: true,
    definitions: definitions.rows.map((row) => row.definition),
    illustrativeQuotes: quotes.rows.map((row) => row.snapshot),
  });
}

export async function readWorkspace(context: Context) {
  const { client, scope } = context;
  const session = await client.query(
    'SELECT csrf_token,expires_at FROM demo_sessions WHERE id=$1',
    [scope.sessionId],
  );
  const snapshot = await client.query(
    'SELECT snapshot FROM demo_snapshots WHERE session_id=$1 AND generation=$2',
    [scope.sessionId, scope.generation],
  );
  const display = dashboardSchema.parse(snapshot.rows[0].snapshot);
  const trip = await client.query(
    'SELECT payload FROM trips WHERE session_id=$1 AND generation=$2 ORDER BY id LIMIT 1',
    [scope.sessionId, scope.generation],
  );
  const sources = await client.query(
    "SELECT id,type,asset_id,name,masked_ref FROM funding_accounts WHERE session_id=$1 AND generation=$2 ORDER BY CASE type WHEN 'wallet' THEN 0 WHEN 'bank' THEN 1 WHEN 'card' THEN 2 ELSE 3 END,id",
    [scope.sessionId, scope.generation],
  );
  const balances = await readBalances(context);
  return workspaceSchema.parse({
    ...scope,
    fixtureVersion: context.fixtureVersion,
    logicalTime: context.clock,
    readAt: new Date().toISOString(),
    session: {
      id: scope.sessionId,
      generation: scope.generation,
      csrfToken: session.rows[0].csrf_token,
      expiresAt: session.rows[0].expires_at.toISOString(),
    },
    persona: display.persona,
    trip: trip.rows[0]?.payload ?? null,
    sources: sources.rows.map((source) => ({
      ...scope,
      id: source.id,
      type: source.type,
      assetId: source.asset_id,
      name: source.name,
      maskedRef: source.masked_ref,
      fixtureVersion: context.fixtureVersion,
    })),
    balances: balances.balances,
    activity: display.activity,
    activityOrigin: 'test_fixture',
    integrations: {
      ...display.integrations,
      ai: assistantConfig().ANTHROPIC_API_KEY ? 'configured' : 'not_configured',
      t3: privateAdapter() ? 'configured' : 'not_configured',
    },
  });
}

export async function idempotent<T>(
  context: Context,
  operation: string,
  key: string,
  body: unknown,
  action: () => Promise<T>,
): Promise<T> {
  if (!/^[a-zA-Z0-9:_-]{1,120}$/.test(key)) throw new DomainError('INVALID_IDEMPOTENCY_KEY');
  const { client, scope } = context;
  const requestDigest = digest(body);
  const previous = await client.query(
    'SELECT request_digest,response FROM idempotency_records WHERE session_id=$1 AND generation=$2 AND operation=$3 AND key=$4',
    [scope.sessionId, scope.generation, operation, key],
  );
  if (previous.rowCount) {
    if (previous.rows[0].request_digest !== requestDigest)
      throw new DomainError('IDEMPOTENCY_CONFLICT');
    return previous.rows[0].response as T;
  }
  const result = await action();
  await client.query(
    'INSERT INTO idempotency_records(session_id,generation,operation,key,request_digest,response) VALUES($1,$2,$3,$4,$5,$6)',
    [scope.sessionId, scope.generation, operation, key, requestDigest, JSON.stringify(result)],
  );
  return result;
}

export async function reserveFunds(
  pool: Pool,
  scope: Scope,
  input: { key: string; accountRef: string; amount: unknown },
) {
  // Internal accounting primitive only: no public payment endpoint or AI tool exposes it.
  return withGeneration(pool, scope, (context) =>
    idempotent(
      context,
      'reserve',
      input.key,
      { accountRef: input.accountRef, amount: input.amount },
      async () => {
        const amount = quantitySchema.parse(input.amount);
        if (unitsOf(amount) <= 0n) throw new DomainError('INVALID_AMOUNT');
        const balance = (await readBalances(context)).balances.find(
          (balance) => balance.accountRef === input.accountRef,
        );
        if (!balance || balance.assetId !== assetOf(amount))
          throw new DomainError('ACCOUNT_OR_ASSET_MISMATCH');
        if (unitsOf(balance.available) < unitsOf(amount))
          throw new DomainError('INSUFFICIENT_FUNDS');
        const id = `reservation_${randomUUID()}`,
          entry = `entry_${randomUUID()}`;
        await appendJournal(context, {
          id: entry,
          operation: `reserve:${input.key}`,
          asset: assetOf(amount),
          evidence: `fixture:${context.fixtureVersion}`,
          postings: [
            { account: `${input.accountRef}:available`, units: -unitsOf(amount) },
            { account: `${input.accountRef}:reserved`, units: unitsOf(amount) },
          ],
        });
        await context.client.query(
          "INSERT INTO reservations(session_id,generation,id,funding_ref,asset_id,units,state,entry_ref) VALUES($1,$2,$3,$4,$5,$6,'ACTIVE',$7)",
          [
            scope.sessionId,
            scope.generation,
            id,
            input.accountRef,
            assetOf(amount),
            unitsOf(amount).toString(),
            entry,
          ],
        );
        await context.client.query(
          "INSERT INTO outbox_events(session_id,generation,id,type,payload,occurred_at) VALUES($1,$2,$3,'FUNDS_RESERVED',$4,$5)",
          [
            scope.sessionId,
            scope.generation,
            `event_${randomUUID()}`,
            { reservationRef: id, origin: 'simulation' },
            context.clock,
          ],
        );
        return {
          id,
          generation: scope.generation,
          environment: 'simulation' as const,
          state: 'ACTIVE' as const,
        };
      },
    ),
  );
}
export async function advanceClock(pool: Pool, scope: Scope, seconds: number, key: string) {
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 86400)
    throw new DomainError('INVALID_CLOCK_ADVANCE');
  return withGeneration(pool, scope, (context) =>
    idempotent(context, 'advance-clock', key, { seconds }, async () => {
      const next = new Date(Date.parse(context.clock) + seconds * 1000).toISOString();
      await context.client.query(
        'UPDATE financial_generations SET logical_time=$3 WHERE session_id=$1 AND generation=$2',
        [scope.sessionId, scope.generation, next],
      );
      return {
        logicalTime: next,
        generation: scope.generation,
        environment: 'simulation' as const,
      };
    }),
  );
}
export async function resetSession(pool: Pool, sessionId: string, expectedGeneration: number) {
  return withGeneration(
    pool,
    { sessionId, generation: expectedGeneration, environment: 'simulation' },
    async ({ client }) => {
      const result = await client.query(
        'UPDATE demo_snapshots d SET snapshot=f.snapshot,fixture_version=f.version,generation=d.generation+1,updated_at=now() FROM fixture_templates f WHERE d.session_id=$1 AND f.version=$2 RETURNING generation',
        [sessionId, financialFixtureVersion],
      );
      const generation = result.rows[0].generation;
      await client.query('UPDATE demo_sessions SET csrf_token=$2 WHERE id=$1', [
        sessionId,
        randomBytes(32).toString('hex'),
      ]);
      await initializeGeneration(client, { sessionId, generation, environment: 'simulation' });
      return { generation };
    },
  );
}
