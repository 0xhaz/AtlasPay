import { randomUUID } from 'node:crypto';
import {
  preferencesSchema,
  preferenceProposalSchema,
  preferenceRequests,
  applyPreferenceSchema,
  type Preferences,
  type PreferenceProposal,
  type AgentRequest,
} from '../../../packages/contracts/assistant.ts';
import { DomainError, idempotent, type Context } from './financial-store.ts';
import { scoped } from './simulation-store.ts';
export function preferenceIntent(text: AgentRequest['preferenceText']) {
  if (text === null) return null;
  const normalized = text
    .toLowerCase()
    .replace(/[.!?]+$/, '')
    .trim();
  const entry = Object.entries(preferenceRequests).find(
    ([, sentence]) => sentence.toLowerCase().replace(/[.!?]+$/, '') === normalized,
  );
  if (!entry) throw new DomainError('PREFERENCE_REQUEST_UNSUPPORTED');
  return entry[0] as keyof typeof preferenceRequests;
}
export function proposedValues(
  before: Preferences['values'],
  intent: ReturnType<typeof preferenceIntent>,
): Preferences['values'] {
  if (!intent) return before;
  return {
    ...before,
    ...(intent === 'COST'
      ? { routePriority: 'LOWEST_COST' as const }
      : intent === 'PRIVACY'
        ? { routePriority: 'MINIMUM_DISCLOSURE' as const }
        : intent === 'CONCISE'
          ? { explanationStyle: 'CONCISE' as const }
          : { explanationStyle: 'DETAILED' as const }),
  };
}
export async function readPreferences(context: Context): Promise<Preferences> {
  const { client, scope } = context;
  const initial = preferencesSchema.parse({
    ...scope,
    version: 1,
    values: { routePriority: 'LOWEST_COST', explanationStyle: 'CONCISE' },
    updatedAt: new Date().toISOString(),
  });
  await client.query(
    'INSERT INTO travel_preferences(session_id,generation,payload) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [...scoped(scope), initial],
  );
  const row = await client.query(
    'SELECT payload FROM travel_preferences WHERE session_id=$1 AND generation=$2',
    scoped(scope),
  );
  return preferencesSchema.parse(row.rows[0].payload);
}
export async function preparePreference(
  context: Context,
  runRef: string,
  before: Preferences,
  intent: ReturnType<typeof preferenceIntent>,
): Promise<PreferenceProposal> {
  if (!intent) throw new DomainError('PREFERENCE_NOT_REQUESTED');
  const previous = await context.client.query(
    'SELECT payload FROM preference_proposals WHERE session_id=$1 AND generation=$2 AND run_ref=$3',
    [...scoped(context.scope), runRef],
  );
  if (previous.rowCount) return preferenceProposalSchema.parse(previous.rows[0].payload);
  const time = new Date().toISOString();
  const proposal = preferenceProposalSchema.parse({
    ...context.scope,
    id: `preference_${randomUUID()}`,
    runRef,
    baseVersion: before.version,
    before: before.values,
    after: proposedValues(before.values, intent),
    createdAt: time,
    expiresAt: new Date(Date.parse(time) + 600000).toISOString(),
    state: 'PREPARED',
    appliedAt: null,
    authority: 'GUIDANCE_ONLY',
  });
  await context.client.query(
    'INSERT INTO preference_proposals(session_id,generation,id,run_ref,payload) VALUES($1,$2,$3,$4,$5)',
    [...scoped(context.scope), proposal.id, runRef, proposal],
  );
  return proposal;
}
export async function applyPreference(context: Context, input: unknown) {
  const body = applyPreferenceSchema.parse(input);
  if (body.generation !== context.scope.generation) throw new DomainError('STALE_GENERATION');
  return idempotent(context, 'apply-preference-v1', body.key, body, async () => {
    const row = await context.client.query(
      'SELECT p.payload,r.status FROM preference_proposals p JOIN agent_runs r ON(r.session_id=p.session_id AND r.generation=p.generation AND r.id=p.run_ref) WHERE p.session_id=$1 AND p.generation=$2 AND p.id=$3',
      [...scoped(context.scope), body.proposalRef],
    );
    if (!row.rowCount || row.rows[0].status !== 'SUCCEEDED')
      throw new DomainError('PROPOSAL_UNAVAILABLE');
    const proposal = preferenceProposalSchema.parse(row.rows[0].payload),
      current = await readPreferences(context);
    if (
      proposal.state !== 'PREPARED' ||
      proposal.expiresAt <= new Date().toISOString() ||
      proposal.baseVersion !== body.expectedVersion ||
      proposal.baseVersion !== current.version
    )
      throw new DomainError('PREFERENCE_VERSION_CHANGED');
    const updated = preferencesSchema.parse({
      ...current,
      version: current.version + 1,
      values: proposal.after,
      updatedAt: new Date().toISOString(),
    });
    await context.client.query(
      'UPDATE travel_preferences SET version=$3,payload=$4 WHERE session_id=$1 AND generation=$2',
      [...scoped(context.scope), updated.version, updated],
    );
    await context.client.query(
      "UPDATE trips SET payload=jsonb_set(payload,'{preferencesVersion}',to_jsonb($3::integer)) WHERE session_id=$1 AND generation=$2",
      [...scoped(context.scope), updated.version],
    );
    await context.client.query(
      'UPDATE preference_proposals SET payload=$4 WHERE session_id=$1 AND generation=$2 AND id=$3',
      [
        ...scoped(context.scope),
        proposal.id,
        { ...proposal, state: 'APPLIED', appliedAt: updated.updatedAt },
      ],
    );
    return updated;
  });
}
