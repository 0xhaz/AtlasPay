import type { Pool } from 'pg';
import { attemptSchema, recoverySchema, type Scope } from '../../../packages/contracts/core.ts';
import { simulatorEventSchema } from '../../../packages/contracts/simulation.ts';
import { simulatorPlans, simulatorTransitions } from '../../../packages/fixtures/simulator.ts';
import { unitsOf } from '../../../packages/domain/quantities.ts';
import { DomainError, withGeneration, type Context } from '../../api/src/financial-store.ts';
import {
  addTimeline,
  moveFunds,
  readSimulation,
  scoped,
  simulatorEvidence,
  simulationId,
  updateIntent,
  writeLeg,
  writeRun,
} from '../../api/src/simulation-store.ts';

/** Runs inside the caller's session-locked transaction. No transport or external adapter exists. */
export async function applySimulatorEvent(context: Context, eventId: string): Promise<boolean> {
  const { client, scope } = context;
  const selected = await client.query(
    "SELECT * FROM outbox_events WHERE session_id=$1 AND generation=$2 AND id=$3 AND destination='atlaspay_simulator' AND type LIKE 'SIM_%'",
    [...scoped(scope), eventId],
  );
  if (!selected.rowCount || selected.rows[0].processed_at) return false;
  const row = selected.rows[0];
  const prior = await client.query(
    'SELECT 1 FROM inbox_events WHERE session_id=$1 AND generation=$2 AND id=$3 AND processed_at IS NOT NULL',
    [...scoped(scope), eventId],
  );
  async function acknowledge(effect: string) {
    await client.query(
      'INSERT INTO inbox_events(session_id,generation,id,type,payload,occurred_at,processed_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()) ON CONFLICT(session_id,generation,id) DO NOTHING',
      [...scoped(scope), eventId, row.type, { ...row.payload, effect }, row.occurred_at],
    );
    await client.query(
      'UPDATE outbox_events SET processed_at=clock_timestamp() WHERE session_id=$1 AND generation=$2 AND id=$3',
      [...scoped(scope), eventId],
    );
  }
  if (prior.rowCount) {
    await acknowledge('ALREADY_APPLIED');
    return false;
  }
  const parsed = simulatorEventSchema.safeParse(row.payload);
  if (!parsed.success) {
    await acknowledge('INVALID_PAYLOAD');
    return false;
  }
  const event = parsed.data;
  let detail;
  try {
    detail = await readSimulation(context, event.runRef);
  } catch (error) {
    if (error instanceof DomainError && error.code === 'SIMULATION_NOT_FOUND') {
      await acknowledge('INVALID_BINDING');
      return false;
    }
    throw error;
  }
  const { run, attempt, quote } = detail;
  const plan = simulatorPlans[run.scenarioId][event.step];
  if (
    !plan ||
    !attempt ||
    !quote ||
    event.attemptRef !== attempt.id ||
    eventId !== `${attempt.id}:step:${event.step}` ||
    row.type !== plan.type ||
    event.expectedVersion !== event.step + 1 ||
    row.occurred_at.toISOString() !==
      new Date(Date.parse(run.createdAt) + plan.offsetSeconds * 1000).toISOString()
  ) {
    await acknowledge('INVALID_BINDING');
    return false;
  }
  const due = await client.query(
    'SELECT $1::timestamptz<=clock_timestamp() OR $2::timestamptz<=$3::timestamptz AS ready',
    [row.available_at, row.occurred_at, context.clock],
  );
  if (!due.rows[0].ready) return false;
  if (attempt.version < event.expectedVersion) return false; // Future event waits for its prerequisite.
  if (attempt.version > event.expectedVersion || run.state !== 'RUNNING') {
    await acknowledge('STALE_VERSION');
    return false;
  }
  const transition = simulatorTransitions[row.type as keyof typeof simulatorTransitions];
  if (!transition || attempt.state !== transition.from) {
    await acknowledge('INVALID_STATE');
    return false;
  }
  const occurredAt = row.occurred_at.toISOString(),
    eventContext = { ...context, clock: occurredAt };
  const conversion = detail.legs.find((leg) => leg.kind === 'CONVERSION')!,
    merchant = detail.legs.find((leg) => leg.kind === 'MERCHANT')!;
  if (row.type === 'SIM_CONVERSION_SUCCEEDED') {
    await moveFunds(
      eventContext,
      `${attempt.id}:convert:source`,
      'fixture:usdc',
      'source_wallet:reserved',
      'source_wallet:clearing',
      unitsOf(quote.totalSourceDebit),
    );
    await moveFunds(
      eventContext,
      `${attempt.id}:convert:destination`,
      'fiat:THB',
      'source_converted:clearing',
      'source_converted:reserved',
      unitsOf(quote.merchantAmount),
    );
    await client.query(
      "UPDATE reservations SET state='COMMITTED' WHERE session_id=$1 AND generation=$2 AND id=$3 AND state='ACTIVE'",
      [...scoped(scope), `${attempt.id}:source`],
    );
    await client.query(
      "INSERT INTO reservations(session_id,generation,id,funding_ref,asset_id,units,state,entry_ref) VALUES($1,$2,$3,'source_converted','fiat:THB',$4,'ACTIVE',$5)",
      [
        ...scoped(scope),
        `${attempt.id}:converted`,
        quote.merchantAmount.minor,
        `${attempt.id}:convert:destination`,
      ],
    );
    await writeLeg(eventContext, {
      ...conversion,
      state: 'SUCCEEDED',
      version: conversion.version + 1,
      output: quote.merchantAmount,
      updatedAt: occurredAt,
    });
    await writeLeg(eventContext, {
      ...merchant,
      state: 'SUBMITTED',
      version: merchant.version + 1,
      updatedAt: occurredAt,
    });
    await addTimeline(
      eventContext,
      run.id,
      'CONVERSION_SUCCEEDED',
      'Simulated conversion completed. Total fixture-USDC debit includes the reviewed fee; the THB obligation is held for merchant payment.',
    );
  } else if (row.type === 'SIM_MERCHANT_PAID') {
    await moveFunds(
      eventContext,
      `${attempt.id}:merchant:paid`,
      'fiat:THB',
      'source_converted:reserved',
      'source_converted:clearing',
      unitsOf(quote.merchantAmount),
    );
    await client.query(
      "UPDATE reservations SET state='COMMITTED' WHERE session_id=$1 AND generation=$2 AND id=$3 AND state='ACTIVE'",
      [...scoped(scope), `${attempt.id}:converted`],
    );
    await writeLeg(eventContext, {
      ...merchant,
      state: 'SUCCEEDED',
      version: merchant.version + 1,
      output: quote.merchantAmount,
      updatedAt: occurredAt,
    });
    await addTimeline(
      eventContext,
      run.id,
      'MERCHANT_PAID',
      'Simulated merchant payment completed. The receipt is an AtlasPay fixture record, not a provider confirmation.',
    );
  } else {
    const converted = row.type === 'SIM_MERCHANT_REJECTED';
    if (converted) {
      await moveFunds(
        eventContext,
        `${attempt.id}:merchant:recovery`,
        'fiat:THB',
        'source_converted:reserved',
        'source_converted:recovery',
        unitsOf(quote.merchantAmount),
      );
      await client.query(
        "UPDATE reservations SET state='RECOVERY' WHERE session_id=$1 AND generation=$2 AND id=$3 AND state='ACTIVE'",
        [...scoped(scope), `${attempt.id}:converted`],
      );
      await writeLeg(eventContext, {
        ...merchant,
        state: 'REJECTED',
        version: merchant.version + 1,
        updatedAt: occurredAt,
      });
    } else
      await writeLeg(eventContext, {
        ...conversion,
        state: 'STATUS_UNKNOWN',
        version: conversion.version + 1,
        updatedAt: occurredAt,
      });
    const recovery = recoverySchema.parse({
      ...scope,
      id: simulationId('recovery'),
      intentRef: attempt.intentRef,
      attemptRef: attempt.id,
      state: 'OPEN',
      fundsLocation: converted ? 'CONVERTED_HELD' : 'SOURCE',
      amount: converted ? quote.merchantAmount : quote.totalSourceDebit,
      responsibleParty: 'ATLASPAY_SIMULATOR',
      nextAction: converted
        ? 'Inspect the original conversion and merchant references. Converted THB remains under recovery; no automatic refund or second payment.'
        : 'Wait for reconciliation of the original attempt. Fixture-USDC remains reserved at source; do not pay again.',
      evidence: [simulatorEvidence(`ev_${attempt.id}_recovery`, occurredAt)],
    });
    await client.query(
      'INSERT INTO recovery_cases(session_id,generation,id,attempt_ref,payload) VALUES($1,$2,$3,$4,$5)',
      [...scoped(scope), recovery.id, attempt.id, recovery],
    );
    await addTimeline(
      eventContext,
      run.id,
      converted ? 'MERCHANT_REJECTED' : 'PAYMENT_STATUS_UNKNOWN',
      converted
        ? 'Merchant leg failed after simulated conversion. Converted THB is retained under recovery; source debit is not silently reversed.'
        : 'Funding outcome is unknown. Source reservation remains held and another payment for this QR obligation is blocked.',
    );
  }
  const updated = attemptSchema.parse({
    ...attempt,
    state: transition.to,
    version: attempt.version + 1,
    evidence: [
      ...attempt.evidence,
      simulatorEvidence(`ev_${eventId.replaceAll(':', '_')}`, occurredAt),
    ],
  });
  const changed = await client.query(
    'UPDATE payment_attempts SET state=$4,version=$5,payload=$6 WHERE session_id=$1 AND generation=$2 AND id=$3 AND version=$7',
    [...scoped(scope), attempt.id, updated.state, updated.version, updated, attempt.version],
  );
  if (changed.rowCount !== 1) throw new DomainError('EVENT_VERSION_CONFLICT');
  await updateIntent(eventContext, attempt.intentRef, updated.state);
  await writeRun(eventContext, {
    ...run,
    state: transition.to === 'SUBMITTED' ? 'RUNNING' : 'FINISHED',
    outcome: transition.to === 'SUBMITTED' ? null : transition.to,
    version: run.version + 1,
    updatedAt: occurredAt,
  });
  await client.query(
    'UPDATE financial_generations SET logical_time=greatest(logical_time,$3::timestamptz) WHERE session_id=$1 AND generation=$2',
    [...scoped(scope), occurredAt],
  );
  await acknowledge('APPLIED');
  return true;
}
export async function processSimulatorBatch(pool: Pool, limit = 20): Promise<number> {
  const pending = await pool.query(
    `SELECT e.session_id,e.generation,e.id FROM outbox_events e
    JOIN demo_sessions s ON s.id=e.session_id AND s.expires_at>clock_timestamp()
    JOIN demo_snapshots d ON d.session_id=e.session_id AND d.generation=e.generation
    JOIN financial_generations g ON g.session_id=e.session_id AND g.generation=e.generation
    WHERE e.processed_at IS NULL AND e.type LIKE 'SIM_%' AND e.destination='atlaspay_simulator'
    AND (e.available_at<=clock_timestamp() OR e.occurred_at<=g.logical_time)
    ORDER BY e.occurred_at,e.id LIMIT $1`,
    [Math.min(100, Math.max(1, limit))],
  );
  let count = 0;
  for (const row of pending.rows) {
    const scope: Scope = {
      sessionId: row.session_id,
      generation: row.generation,
      environment: 'simulation',
    };
    try {
      if (await withGeneration(pool, scope, (context) => applySimulatorEvent(context, row.id)))
        count++;
    } catch (error) {
      if (
        error instanceof DomainError &&
        ['STALE_GENERATION', 'SESSION_REQUIRED'].includes(error.code)
      )
        continue;
      throw error;
    }
  }
  return count;
}
