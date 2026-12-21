import { z } from 'zod';
import { scopeSchema, evidenceSchema, agentReportSchema } from './core.ts';
const ref = z
    .string()
    .min(1)
    .max(120)
    .regex(/^[a-zA-Z0-9:_-]+$/),
  time = z.iso.datetime({ precision: 3 });
export const workflowSchema = z.enum(['readiness', 'payment-assistance', 'recovery-assistance']);
export const preferenceValuesSchema = z
  .object({
    routePriority: z.enum(['LOWEST_COST', 'MINIMUM_DISCLOSURE']),
    explanationStyle: z.enum(['CONCISE', 'DETAILED']),
  })
  .strict();
export const preferencesSchema = z
  .object({
    ...scopeSchema.shape,
    version: z.number().int().positive(),
    values: preferenceValuesSchema,
    updatedAt: time,
  })
  .strict();
export const preferenceRequests = {
  COST: 'Prefer the lowest complete cost.',
  PRIVACY: 'Prioritize minimal disclosure.',
  CONCISE: 'Keep explanations concise.',
  DETAILED: 'Show detailed explanations.',
} as const;
export const preferenceIntentSchema = z.enum(['COST', 'PRIVACY', 'CONCISE', 'DETAILED']);
export const agentStartSchema = z
  .object({
    generation: z.number().int().positive(),
    key: ref,
    workflow: workflowSchema,
    reviewRef: ref.nullable(),
    paymentRef: ref.nullable(),
    preferenceText: z.string().max(240).nullable(),
  })
  .strict();
export const applyPreferenceSchema = z
  .object({
    generation: z.number().int().positive(),
    key: ref,
    proposalRef: ref,
    expectedVersion: z.number().int().positive(),
    confirm: z.literal(true),
  })
  .strict();
export const preferenceProposalSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    runRef: ref,
    baseVersion: z.number().int().positive(),
    before: preferenceValuesSchema,
    after: preferenceValuesSchema,
    createdAt: time,
    expiresAt: time,
    state: z.enum(['PREPARED', 'APPLIED']),
    appliedAt: time.nullable(),
    authority: z.literal('GUIDANCE_ONLY'),
  })
  .strict();
export const assistantFactSchema = z
  .object({
    id: ref,
    status: z.enum(['READY', 'ACTION_REQUIRED', 'UNKNOWN', 'UNSUPPORTED']),
    explanation: z.string().max(1000),
    evidence: evidenceSchema,
    action: z
      .object({ type: z.enum(['OPEN_TRIP', 'REVIEW_ROUTE', 'OPEN_RECOVERY']), reference: ref })
      .strict()
      .nullable(),
  })
  .strict();
export const modelDraftSchema = z
  .object({ findingRefs: z.array(ref).min(1).max(8), preferenceProposalRef: ref.nullable() })
  .strict();
export const assistantRunSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    workflow: workflowSchema,
    status: z.enum(['RUNNING', 'SUCCEEDED', 'UNAVAILABLE', 'FAILED', 'CANCELLED']),
    origin: z.enum(['none', 'anthropic_live', 'openai_live', 'test_double']),
    modelId: z.string().max(120).nullable(),
    promptVersion: z.enum(['atlaspay-assistant-1', 'atlaspay-assistant-2', 'atlaspay-assistant-3']),
    createdAt: time,
    completedAt: time.nullable(),
    expiresAt: time,
    errorCode: z.string().max(100).nullable(),
    report: agentReportSchema.nullable(),
    facts: z.array(assistantFactSchema).max(16),
    proposal: preferenceProposalSchema.nullable(),
    receipt: z
      .object({
        responseIds: z.array(z.string().max(200)).max(4),
        requestIds: z.array(z.string().max(200)).max(4),
        observedModels: z.array(z.string().max(120)).max(4),
        rounds: z.number().int().min(0).max(4),
        toolCalls: z.number().int().min(0).max(8),
        inputTokens: z.number().int().nonnegative(),
        outputTokens: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict()
  .superRefine((r, ctx) => {
    if ((r.status === 'SUCCEEDED') !== Boolean(r.report))
      ctx.addIssue({ code: 'custom', message: 'Only validated completed runs have a report' });
    if (
      r.report &&
      (r.report.sessionId !== r.sessionId ||
        r.report.generation !== r.generation ||
        r.report.runId !== r.id ||
        r.report.workflow !== r.workflow ||
        r.report.modelId !== r.modelId)
    )
      ctx.addIssue({ code: 'custom', message: 'Report scope mismatch' });
    const facts = new Map(r.facts.map((f) => [f.id, f]));
    if (
      r.report?.findings.some((f) => {
        const fact = facts.get(f.code);
        return (
          !fact ||
          f.status !== fact.status ||
          f.explanation !== fact.explanation ||
          f.evidenceRefs.length !== 1 ||
          f.evidenceRefs[0] !== fact.evidence.id
        );
      })
    )
      ctx.addIssue({ code: 'custom', message: 'Report must preserve service facts' });
    if (
      r.proposal &&
      (r.proposal.sessionId !== r.sessionId ||
        r.proposal.generation !== r.generation ||
        r.proposal.runRef !== r.id)
    )
      ctx.addIssue({ code: 'custom', message: 'Proposal scope mismatch' });
    const allowedActions = new Set(
      r.facts.flatMap((fact) =>
        fact.action ? [`${fact.action.type}:${fact.action.reference}`] : [],
      ),
    );
    if (r.proposal) allowedActions.add(`REVIEW_PREFERENCES:${r.proposal.id}`);
    if (
      r.report?.proposedActions.some(
        (action) => !allowedActions.has(`${action.type}:${action.reference}`),
      )
    )
      ctx.addIssue({ code: 'custom', message: 'Report action is not grounded' });
    if (['anthropic_live', 'openai_live'].includes(r.origin) && !r.receipt.responseIds.length)
      ctx.addIssue({ code: 'custom', message: 'Live provenance needs an actual response receipt' });
  });
export const assistantStateSchema = z
  .object({
    ...scopeSchema.shape,
    provider: z
      .object({
        status: z.enum(['not_configured', 'configured', 'test_double']),
        modelId: z.string().max(120).nullable(),
        promptVersion: z.enum([
          'atlaspay-assistant-1',
          'atlaspay-assistant-2',
          'atlaspay-assistant-3',
        ]),
        maxRounds: z.literal(4),
        maxTools: z.literal(8),
        deadlineSeconds: z.literal(45),
        sessionDailyLimit: z.number().int().positive(),
        globalDailyLimit: z.number().int().positive(),
      })
      .strict(),
    contexts: z.object({ reviewRef: ref.nullable(), paymentRef: ref.nullable() }).strict(),
    preferences: preferencesSchema,
    continuity: z.array(assistantFactSchema).max(16),
    runs: z.array(assistantRunSchema).max(5),
    serverTime: time,
  })
  .strict()
  .superRefine((s, ctx) => {
    if (
      s.preferences.sessionId !== s.sessionId ||
      s.preferences.generation !== s.generation ||
      s.runs.some((r) => r.sessionId !== s.sessionId || r.generation !== s.generation)
    )
      ctx.addIssue({ code: 'custom', message: 'Assistant state scope mismatch' });
  });
export type AgentRequest = z.infer<typeof agentStartSchema>;
export type AssistantRun = z.infer<typeof assistantRunSchema>;
export type AssistantFact = z.infer<typeof assistantFactSchema>;
export type Preferences = z.infer<typeof preferencesSchema>;
export type PreferenceProposal = z.infer<typeof preferenceProposalSchema>;
export type AssistantState = z.infer<typeof assistantStateSchema>;
