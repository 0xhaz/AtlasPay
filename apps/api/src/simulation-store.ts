import { randomUUID } from 'node:crypto';
import {
  approvalSchema,
  attemptSchema,
  intentSchema,
  scenarioDefinitionSchema,
  type Scope,
  type RouteQuote,
} from '../../../packages/contracts/core.ts';
import {
  simulationStartSchema,
  simulationRunSchema,
  simulationDetailSchema,
  simulationListSchema,
  simulationLegSchema,
  simulationTimelineSchema,
  type SimulationRun,
  type SimulationLeg,
} from '../../../packages/contracts/simulation.ts';
import { reviewSchema } from '../../../packages/contracts/review.ts';
import { simulatorFixtureVersion, simulatorPlans } from '../../../packages/fixtures/simulator.ts';
import { canonicalJson, validateQuote } from '../../../packages/domain/quotes.ts';
import { unitsOf } from '../../../packages/domain/quantities.ts';
import {
  appendJournal,
  DomainError,
  idempotent,
  readBalances,
  type Context,
} from './financial-store.ts';
import { reviewTime } from './review-store.ts';
import { latestPrivateCheck } from './private-service.ts';
import { privateCheckSchema } from '../../../packages/contracts/privacy.ts';
export const simulationId = (prefix: string) => `${prefix}_${randomUUID()}`;
export const scoped = (scope: Scope) => [scope.sessionId, scope.generation];
export const simulatorEvidence = (reference: string, time: string) => ({
  id: reference,
  kind: 'test_fixture' as const,
  origin: 'simulation' as const,
  reference: 'fixture:simulator-1',
  observedAt: time,
  expiresAt: null,
  fixtureVersion: simulatorFixtureVersion,
});
export async function addTimeline(
  context: Context,
  runRef: string,
  type: string,
  description: string,
) {
  const sequence = await context.client.query(
    'SELECT coalesce(max(sequence),0)+1 AS next FROM simulation_timeline WHERE session_id=$1 AND generation=$2 AND run_ref=$3',
    [...scoped(context.scope), runRef],
  );
  const id = simulationId('timeline');
  const entry = simulationTimelineSchema.parse({
    ...context.scope,
    id,
    runRef,
    sequence: sequence.rows[0].next,
    type,
    occurredAt: context.clock,
    description,
    evidence: simulatorEvidence(id, context.clock),
  });
  await context.client.query(
    'INSERT INTO simulation_timeline(session_id,generation,id,run_ref,sequence,payload) VALUES($1,$2,$3,$4,$5,$6)',
    [...scoped(context.scope), id, runRef, entry.sequence, entry],
  );
}
export async function writeRun(context: Context, run: SimulationRun) {
  simulationRunSchema.parse(run);
  await context.client.query(
    'UPDATE simulation_runs SET payload=$4 WHERE session_id=$1 AND generation=$2 AND id=$3',
    [...scoped(context.scope), run.id, run],
  );
  await context.client.query(
    'UPDATE scenario_runs SET state=$4 WHERE session_id=$1 AND generation=$2 AND id=$3',
    [...scoped(context.scope), run.id, run.state === 'RUNNING' ? 'RUNNING' : 'FINISHED'],
  );
}
export async function writeLeg(context: Context, leg: SimulationLeg) {
  simulationLegSchema.parse(leg);
  await context.client.query(
    'INSERT INTO payment_legs(session_id,generation,id,attempt_ref,state,payload) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(session_id,generation,id) DO UPDATE SET state=excluded.state,payload=excluded.payload',
    [...scoped(context.scope), leg.id, leg.attemptRef, leg.state, leg],
  );
}
export async function readSimulation(context: Context, id: string) {
  if (!/^[a-zA-Z0-9:_-]{1,120}$/.test(id)) throw new DomainError('SIMULATION_NOT_FOUND');
  const { client, scope } = context;
  const result = await client.query(
    'SELECT r.payload,v.snapshot,a.payload AS approval FROM simulation_runs r JOIN qr_reviews v ON (v.session_id=r.session_id AND v.generation=r.generation AND v.id=r.review_ref) LEFT JOIN simulation_approvals a ON (a.session_id=r.session_id AND a.generation=r.generation AND a.id=r.approval_ref) WHERE r.session_id=$1 AND r.generation=$2 AND r.id=$3',
    [...scoped(scope), id],
  );
  if (!result.rowCount) throw new DomainError('SIMULATION_NOT_FOUND');
  const run = simulationRunSchema.parse(result.rows[0].payload),
    review = reviewSchema.parse(result.rows[0].snapshot);
  const privateRow = run.privateCheckRef
    ? await client.query(
        'SELECT payload FROM private_check_runs WHERE session_id=$1 AND generation=$2 AND id=$3',
        [...scoped(scope), run.privateCheckRef],
      )
    : null;
  const approval = result.rows[0].approval ? approvalSchema.parse(result.rows[0].approval) : null;
  const quote = approval ? (review.quotes.find((q) => q.id === approval.quoteRef) ?? null) : null;
  const attempts = await client.query(
    'SELECT payload FROM payment_attempts WHERE session_id=$1 AND generation=$2 AND run_ref=$3',
    [...scoped(scope), id],
  );
  const attempt = attempts.rowCount ? attemptSchema.parse(attempts.rows[0].payload) : null;
  const legs = attempt
    ? await client.query(
        'SELECT payload FROM payment_legs WHERE session_id=$1 AND generation=$2 AND attempt_ref=$3 ORDER BY id',
        [...scoped(scope), attempt.id],
      )
    : { rows: [] };
  const recovery = attempt
    ? await client.query(
        'SELECT payload FROM recovery_cases WHERE session_id=$1 AND generation=$2 AND attempt_ref=$3',
        [...scoped(scope), attempt.id],
      )
    : { rows: [] };
  const timeline = await client.query(
    'SELECT payload FROM simulation_timeline WHERE session_id=$1 AND generation=$2 AND run_ref=$3 ORDER BY sequence',
    [...scoped(scope), id],
  );
  return simulationDetailSchema.parse({
    ...scope,
    run,
    privateCheck: privateRow?.rows[0]?.payload ?? null,
    assessment: review.assessment,
    quote,
    approval,
    attempt,
    legs: legs.rows.map((r) => r.payload),
    recovery: recovery.rows[0]?.payload ?? null,
    timeline: timeline.rows.map((r) => r.payload),
    receipt:
      attempt?.state === 'PAID' && quote
        ? {
            ...scope,
            id: `receipt_${attempt.id}`,
            attemptRef: attempt.id,
            runRef: run.id,
            merchantName: review.assessment.merchantDisplayName,
            merchantAmount: quote.merchantAmount,
            totalSourceDebit: quote.totalSourceDebit,
            paidAt: run.updatedAt,
            provenance: 'ATLASPAY_SIMULATOR_NO_LIVE_FUNDS',
          }
        : null,
  });
}
export async function readSimulations(context: Context) {
  const rows = await context.client.query(
    'SELECT id FROM simulation_runs WHERE session_id=$1 AND generation=$2 ORDER BY ordinal DESC LIMIT 50',
    scoped(context.scope),
  );
  const simulations = [];
  for (const row of rows.rows) simulations.push(await readSimulation(context, row.id));
  return simulationListSchema.parse({ ...context.scope, simulations });
}
export async function updateIntent(context: Context, intentRef: string, state: string) {
  const row = await context.client.query(
    'SELECT payload FROM payment_intents WHERE session_id=$1 AND generation=$2 AND id=$3',
    [...scoped(context.scope), intentRef],
  );
  if (!row.rowCount) throw new DomainError('REVIEW_CHANGED');
  const intent = intentSchema.parse({
    ...row.rows[0].payload,
    state,
    version: row.rows[0].payload.version + 1,
  });
  await context.client.query(
    'UPDATE payment_intents SET state=$4,version=$5,payload=$6 WHERE session_id=$1 AND generation=$2 AND id=$3',
    [...scoped(context.scope), intentRef, state, intent.version, intent],
  );
}
export async function moveFunds(
  context: Context,
  operation: string,
  asset: 'fixture:usdc' | 'fiat:THB',
  from: string,
  to: string,
  amount: bigint,
) {
  await appendJournal(context, {
    id: operation,
    operation,
    asset,
    evidence: 'fixture:simulator-1',
    postings: [
      { account: from, units: -amount },
      { account: to, units: amount },
    ],
  });
}
export async function startSimulation(context: Context, input: unknown) {
  const body = simulationStartSchema.parse(input);
  if (body.generation !== context.scope.generation) throw new DomainError('STALE_GENERATION');
  return idempotent(context, 'start-simulation-v1', body.key, body, async () => {
    const { client, scope } = context,
      runId = simulationId('sim');
    const found = await client.query(
      'SELECT snapshot,approval_ref,superseded FROM qr_reviews WHERE session_id=$1 AND generation=$2 AND id=$3',
      [...scoped(scope), body.reviewRef],
    );
    if (!found.rowCount || found.rows[0].superseded) throw new DomainError('REVIEW_CHANGED');
    const existing = await client.query(
      'SELECT id FROM simulation_runs WHERE session_id=$1 AND generation=$2 AND review_ref=$3',
      [...scoped(scope), body.reviewRef],
    );
    if (existing.rowCount) throw new DomainError('APPROVAL_USED');
    const review = reviewSchema.parse(found.rows[0].snapshot),
      time = await reviewTime(context);
    let approval = null,
      quote: RouteQuote | null = null,
      expired = false;
    if (body.scenarioId === 'S02') {
      if (review.assessment.accountType !== 'personal' || review.intent || review.quotes.length)
        throw new DomainError('SCENARIO_MISMATCH');
    } else {
      if (
        !found.rows[0].approval_ref ||
        !review.intent ||
        review.assessment.parserStatus !== 'VALID' ||
        review.assessment.parserVersion !== 'thai-bill-ascii-1' ||
        review.assessment.eligibility !== 'ELIGIBLE'
      )
        throw new DomainError('APPROVAL_REQUIRED');
      const row = await client.query(
        'SELECT payload FROM simulation_approvals WHERE session_id=$1 AND generation=$2 AND id=$3',
        [...scoped(scope), found.rows[0].approval_ref],
      );
      approval = approvalSchema.parse(row.rows[0]?.payload);
      if (approval.consumedAt) throw new DomainError('APPROVAL_USED');
      quote = review.quotes.find((q) => q.id === approval!.quoteRef) ?? null;
      if (
        !quote ||
        approval.intentRef !== review.intent.id ||
        approval.intentVersion !== review.intent.version ||
        approval.nonce !== review.nonce ||
        approval.routeDigest !== quote.routeDigest ||
        approval.expiresAt !== review.expiresAt
      )
        throw new DomainError('QUOTE_CHANGED');
      const current = await client.query(
        'SELECT payload FROM payment_intents WHERE session_id=$1 AND generation=$2 AND id=$3',
        [...scoped(scope), review.intent.id],
      );
      const stored = await client.query(
        'SELECT snapshot FROM route_quotes WHERE session_id=$1 AND generation=$2 AND id=$3',
        [...scoped(scope), quote.id],
      );
      if (
        !current.rowCount ||
        canonicalJson(current.rows[0].payload) !== canonicalJson(review.intent) ||
        review.intent.state !== 'QUOTED'
      )
        throw new DomainError('REVIEW_CHANGED');
      if (!stored.rowCount || canonicalJson(stored.rows[0].snapshot) !== canonicalJson(quote))
        throw new DomainError('QUOTE_CHANGED');
      try {
        validateQuote(quote, quote.createdAt);
      } catch {
        throw new DomainError('QUOTE_CHANGED');
      }
      expired = time >= quote.expiresAt || time < quote.createdAt || body.scenarioId === 'S04';
      const tracked = await client.query(
        'SELECT run_ref FROM simulation_obligations WHERE session_id=$1 AND generation=$2 AND qr_digest=$3',
        [...scoped(scope), review.assessment.qrDigest],
      );
      if (tracked.rowCount) throw new DomainError('PAYMENT_ALREADY_TRACKED');
    }
    const definitionResult = await client.query(
      'SELECT definition FROM scenario_runs WHERE session_id=$1 AND generation=$2 AND scenario_id=$3 AND is_definition',
      [...scoped(scope), body.scenarioId],
    );
    const definition = scenarioDefinitionSchema.parse(definitionResult.rows[0]?.definition);
    let privateCheck = null;
    if (body.privateCheckRef) {
      if (body.scenarioId === 'S02' || expired)
        throw new DomainError('PRIVATE_CHECK_NOT_APPLICABLE');
      const latest = await latestPrivateCheck(context);
      if (
        !latest ||
        latest.id !== body.privateCheckRef ||
        !['ALLOW', 'DENY'].includes(latest.status) ||
        !latest.expiresAt ||
        Date.parse(latest.expiresAt) <= Date.now() ||
        !latest.checkedAt ||
        Date.parse(latest.checkedAt) > Date.now()
      )
        throw new DomainError('PRIVATE_CHECK_STALE_OR_UNAVAILABLE');
      privateCheck = privateCheckSchema.parse(latest);
      if (body.scenarioId === 'S03' && privateCheck.status !== 'DENY')
        throw new DomainError('SCENARIO_MISMATCH');
    }
    const policy =
      body.scenarioId === 'S02' || expired
        ? 'NOT_CHECKED'
        : privateCheck
          ? (`${privateCheck.status}_${privateCheck.origin === 't3_live' ? 'T3' : 'DOUBLE'}` as SimulationRun['policy'])
          : definition.policyFixture;
    const denied = policy === 'DENY_DOUBLE' || policy === 'DENY_T3';
    const outcome =
      body.scenarioId === 'S02'
        ? 'BLOCKED_NO_DEBIT'
        : expired
          ? 'EXPIRED_REVIEW_REQUIRED'
          : denied
            ? 'DENIED_NO_DEBIT'
            : null;
    const policyRef = policy === 'NOT_CHECKED' ? null : simulationId('policy');
    const run = simulationRunSchema.parse({
      ...scope,
      id: runId,
      scenarioId: body.scenarioId,
      fixtureVersion: simulatorFixtureVersion,
      reviewRef: review.id,
      approvalRef: approval?.id ?? null,
      state: outcome ? 'FINISHED' : 'RUNNING',
      outcome,
      policy,
      policyRef,
      privateCheckRef: privateCheck?.id ?? null,
      createdAt: context.clock,
      updatedAt: context.clock,
      version: 1,
    });
    if (policyRef)
      await client.query(
        'INSERT INTO policy_decisions(session_id,generation,id,origin,payload) VALUES($1,$2,$3,$4,$5)',
        [
          ...scoped(scope),
          policyRef,
          privateCheck?.origin === 't3_live' ? 't3_live' : 'simulation',
          {
            ...scope,
            id: policyRef,
            decision: policy,
            scope: 'ISOLATED_SIMULATOR_ONLY',
            reviewRef: review.id,
            evidence: privateCheck?.evidence ?? simulatorEvidence(policyRef, context.clock),
            privateCheckRef: privateCheck?.id ?? null,
          },
        ],
      );
    await client.query(
      'INSERT INTO scenario_runs(session_id,generation,id,scenario_id,state,definition,is_definition) VALUES($1,$2,$3,$4,$5,$6,false)',
      [...scoped(scope), runId, body.scenarioId, run.state, definition],
    );
    await client.query(
      'INSERT INTO simulation_runs(session_id,generation,id,review_ref,approval_ref,payload) VALUES($1,$2,$3,$4,$5,$6)',
      [...scoped(scope), runId, review.id, approval?.id ?? null, run],
    );
    await addTimeline(
      context,
      runId,
      'SCENARIO_STARTED',
      `Local ${body.scenarioId} scenario selected. Settlement events use simulator fixtures.${privateCheck ? ' A saved synthetic readiness observation is attached; it does not authorize spending or prove current delegation.' : ' Policy uses a labeled local test double.'}`,
    );
    if (!approval || !quote || !review.intent) {
      await addTimeline(
        context,
        runId,
        'PERSONAL_QR_BLOCKED',
        'Personal proxy QR blocked before funding. No journal movement.',
      );
      return readSimulation(context, runId);
    }
    const consumed = approvalSchema.parse({ ...approval, consumedAt: time });
    await client.query(
      'UPDATE simulation_approvals SET payload=$4 WHERE session_id=$1 AND generation=$2 AND id=$3',
      [...scoped(scope), approval.id, consumed],
    );
    const attemptId = simulationId('attempt'),
      state = expired ? 'EXPIRED' : denied ? 'REJECTED' : 'FUNDING_PENDING';
    const attempt = attemptSchema.parse({
      ...scope,
      id: attemptId,
      intentRef: review.intent.id,
      approvalRef: approval.id,
      scenarioRunRef: runId,
      state,
      version: 1,
      createdAt: context.clock,
      evidence: [simulatorEvidence(`ev_${attemptId}`, context.clock)],
    });
    await client.query(
      'INSERT INTO payment_attempts(session_id,generation,id,intent_ref,approval_ref,run_ref,state,version,payload) VALUES($1,$2,$3,$4,$5,$6,$7,1,$8)',
      [...scoped(scope), attempt.id, attempt.intentRef, approval.id, runId, state, attempt],
    );
    await updateIntent(context, review.intent.id, state);
    for (const kind of ['CONVERSION', 'MERCHANT'] as const)
      await writeLeg(context, {
        ...scope,
        id: `${attemptId}:${kind}`,
        attemptRef: attemptId,
        kind,
        state: outcome
          ? expired
            ? 'EXPIRED'
            : 'REJECTED'
          : kind === 'CONVERSION'
            ? 'SUBMITTED'
            : 'PENDING',
        version: 1,
        input: kind === 'CONVERSION' ? quote.totalSourceDebit : quote.merchantAmount,
        output: null,
        updatedAt: context.clock,
      });
    if (outcome) {
      await addTimeline(
        context,
        runId,
        expired
          ? 'QUOTE_EXPIRED'
          : privateCheck
            ? 'SAVED_READINESS_DENIED'
            : 'POLICY_DENIED_DOUBLE',
        expired
          ? 'Review expiry validation blocked funding. S04 explicitly evaluates the fixture at quote expiry. Fresh review is required.'
          : privateCheck
            ? 'The attached saved synthetic readiness verdict was DENY. No funds reserved; no new provider call was made.'
            : 'A labeled policy DENY test double rejected this simulation. No T3 call and no funds reserved.',
      );
      return readSimulation(context, runId);
    }
    const balances = await readBalances(context),
      wallet = balances.balances.find(
        (b) => b.accountRef === quote!.sourceAccountRef && b.assetId === 'fixture:usdc',
      );
    if (!wallet || unitsOf(wallet.available) < unitsOf(quote.totalSourceDebit))
      throw new DomainError('INSUFFICIENT_AVAILABLE_FUNDS');
    if (
      quote.sourceAccountRef !== 'source_wallet' ||
      !(
        await client.query(
          "SELECT 1 FROM funding_accounts WHERE session_id=$1 AND generation=$2 AND id='source_converted' AND asset_id='fiat:THB'",
          scoped(scope),
        )
      ).rowCount
    )
      throw new DomainError('SCENARIO_MISMATCH');
    await client.query(
      'INSERT INTO simulation_obligations(session_id,generation,qr_digest,run_ref) VALUES($1,$2,$3,$4)',
      [...scoped(scope), review.assessment.qrDigest, runId],
    );
    const operation = `${attemptId}:reserve`;
    await moveFunds(
      context,
      operation,
      'fixture:usdc',
      'source_wallet:available',
      'source_wallet:reserved',
      unitsOf(quote.totalSourceDebit),
    );
    await client.query(
      "INSERT INTO reservations(session_id,generation,id,funding_ref,asset_id,units,state,entry_ref) VALUES($1,$2,$3,'source_wallet','fixture:usdc',$4,'ACTIVE',$5)",
      [...scoped(scope), `${attemptId}:source`, quote.totalSourceDebit.atomic, operation],
    );
    await addTimeline(
      context,
      runId,
      'FUNDS_RESERVED',
      'Fixture-USDC reserved atomically with the attempt and durable event queue. Policy ALLOW is a local test double, not T3 evidence.',
    );
    for (const [step, event] of simulatorPlans[body.scenarioId].entries())
      await client.query(
        "INSERT INTO outbox_events(session_id,generation,id,type,payload,occurred_at,available_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+$7*interval '1 second')",
        [
          ...scoped(scope),
          `${attemptId}:step:${step}`,
          event.type,
          {
            runRef: runId,
            attemptRef: attemptId,
            step,
            expectedVersion: step + 1,
            fixtureVersion: simulatorFixtureVersion,
          },
          new Date(Date.parse(context.clock) + event.offsetSeconds * 1000).toISOString(),
          event.offsetSeconds,
        ],
      );
    return readSimulation(context, runId);
  });
}
