import { z } from 'zod';
import { privateCheckSchema } from './privacy.ts';
import {
  scopeSchema,
  scenarioIdSchema,
  attemptSchema,
  assessmentSchema,
  quoteSchema,
  recoverySchema,
  quantitySchema,
  approvalSchema,
  evidenceSchema,
} from './core.ts';
const ref = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z0-9:_-]+$/);
const time = z.iso.datetime({ precision: 3 });
export const simulationStartSchema = z
  .object({
    generation: z.number().int().positive(),
    key: ref,
    reviewRef: ref,
    scenarioId: scenarioIdSchema,
    privateCheckRef: ref.optional(),
  })
  .strict();
export const simulationOutcomeSchema = z.enum([
  'PAID',
  'BLOCKED_NO_DEBIT',
  'DENIED_NO_DEBIT',
  'EXPIRED_REVIEW_REQUIRED',
  'STATUS_UNKNOWN',
  'RECOVERY_REQUIRED',
]);
export const simulationRunSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    scenarioId: scenarioIdSchema,
    fixtureVersion: z.literal('simulator-1'),
    reviewRef: ref,
    approvalRef: ref.nullable(),
    state: z.enum(['RUNNING', 'FINISHED']),
    outcome: simulationOutcomeSchema.nullable(),
    policy: z.enum(['NOT_CHECKED', 'ALLOW_DOUBLE', 'DENY_DOUBLE', 'ALLOW_T3', 'DENY_T3']),
    policyRef: ref.nullable(),
    privateCheckRef: ref.nullable().default(null),
    createdAt: time,
    updatedAt: time,
    version: z.number().int().positive(),
  })
  .strict();
export const simulationLegSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    attemptRef: ref,
    kind: z.enum(['CONVERSION', 'MERCHANT']),
    state: z.enum(['PENDING', 'SUBMITTED', 'SUCCEEDED', 'REJECTED', 'EXPIRED', 'STATUS_UNKNOWN']),
    version: z.number().int().positive(),
    input: quantitySchema,
    output: quantitySchema.nullable(),
    updatedAt: time,
  })
  .strict();
export const simulationTimelineSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    runRef: ref,
    sequence: z.number().int().positive(),
    type: ref,
    occurredAt: time,
    description: z.string().max(500),
    evidence: evidenceSchema,
  })
  .strict();
export const simulationReceiptSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    attemptRef: ref,
    runRef: ref,
    merchantName: z.string(),
    merchantAmount: quantitySchema,
    totalSourceDebit: quantitySchema,
    paidAt: time,
    provenance: z.literal('ATLASPAY_SIMULATOR_NO_LIVE_FUNDS'),
  })
  .strict();
export const simulationDetailSchema = z
  .object({
    ...scopeSchema.shape,
    run: simulationRunSchema,
    assessment: assessmentSchema,
    quote: quoteSchema.nullable(),
    approval: approvalSchema.nullable(),
    attempt: attemptSchema.nullable(),
    legs: z.array(simulationLegSchema).max(2),
    recovery: recoverySchema.nullable(),
    timeline: z.array(simulationTimelineSchema).max(20),
    receipt: simulationReceiptSchema.nullable(),
    privateCheck: privateCheckSchema.nullable().default(null),
  })
  .strict()
  .superRefine((detail, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
    if ((detail.privateCheck?.id ?? null) !== detail.run.privateCheckRef)
      fail('Private check binding mismatch');
    const privateCheck = detail.privateCheck;
    if (
      privateCheck &&
      (!['ALLOW', 'DENY'].includes(privateCheck.status) ||
        detail.run.policy !==
          `${privateCheck.status}_${privateCheck.origin === 't3_live' ? 'T3' : 'DOUBLE'}`)
    )
      fail('Private policy outcome or provenance mismatch');
    if (detail.run.policy.endsWith('_T3') && privateCheck?.origin !== 't3_live')
      fail('T3 policy requires actual saved provider evidence');
    if ((detail.run.state === 'RUNNING') !== (detail.run.outcome === null))
      fail('Run outcome/state mismatch');
    if (
      detail.run.approvalRef !== (detail.approval?.id ?? null) ||
      (detail.quote &&
        (detail.quote.assessmentRef !== detail.assessment.id ||
          detail.approval?.quoteRef !== detail.quote.id ||
          detail.approval?.routeDigest !== detail.quote.routeDigest))
    )
      fail('Quote/approval binding mismatch');
    if (
      detail.attempt &&
      (!detail.approval?.consumedAt ||
        detail.legs.length !== 2 ||
        new Set(detail.legs.map((leg) => leg.kind)).size !== 2)
    )
      fail('Attempt requires consumed approval and two separate legs');
    const expectedStates = {
      PAID: 'PAID',
      DENIED_NO_DEBIT: 'REJECTED',
      EXPIRED_REVIEW_REQUIRED: 'EXPIRED',
      STATUS_UNKNOWN: 'STATUS_UNKNOWN',
      RECOVERY_REQUIRED: 'RECOVERY_REQUIRED',
      BLOCKED_NO_DEBIT: null,
    };
    if (
      detail.run.outcome &&
      (detail.attempt?.state ?? null) !== expectedStates[detail.run.outcome]
    )
      fail('Attempt outcome mismatch');
    if ((detail.run.outcome === 'PAID') !== Boolean(detail.receipt))
      fail('Paid simulation requires its receipt');
    if (
      Boolean(detail.recovery) !==
      ['STATUS_UNKNOWN', 'RECOVERY_REQUIRED'].includes(detail.run.outcome ?? '')
    )
      fail('Unresolved simulation requires its recovery case');
    if (
      detail.receipt &&
      (!detail.quote ||
        JSON.stringify(detail.receipt.merchantAmount) !==
          JSON.stringify(detail.quote.merchantAmount) ||
        JSON.stringify(detail.receipt.totalSourceDebit) !==
          JSON.stringify(detail.quote.totalSourceDebit) ||
        detail.receipt.merchantName !== detail.assessment.merchantDisplayName ||
        detail.receipt.paidAt !== detail.run.updatedAt)
    )
      fail('Receipt obligation mismatch');
    const fixtureEvidence = [
      ...detail.timeline.map((entry) => entry.evidence),
      ...(detail.attempt?.evidence ?? []),
      ...(detail.recovery?.evidence ?? []),
    ];
    if (
      fixtureEvidence.some((e) => e.origin !== 'simulation' || e.fixtureVersion !== 'simulator-1')
    )
      fail('Simulator evidence must retain fixture provenance');
    const children = [
      detail.run,
      detail.assessment,
      ...(detail.quote ? [detail.quote] : []),
      ...(detail.approval ? [detail.approval] : []),
      ...(detail.attempt ? [detail.attempt] : []),
      ...detail.legs,
      ...(detail.recovery ? [detail.recovery] : []),
      ...detail.timeline,
      ...(detail.receipt ? [detail.receipt] : []),
      ...(detail.privateCheck ? [detail.privateCheck] : []),
    ];
    if (
      children.some(
        (v) =>
          v.sessionId !== detail.sessionId ||
          v.generation !== detail.generation ||
          v.environment !== detail.environment,
      )
    )
      ctx.addIssue({ code: 'custom', message: 'Simulation scope mismatch' });
    if (
      detail.attempt &&
      (detail.attempt.scenarioRunRef !== detail.run.id ||
        detail.attempt.approvalRef !== detail.approval?.id ||
        detail.attempt.intentRef !== detail.approval?.intentRef ||
        detail.legs.some((l) => l.attemptRef !== detail.attempt!.id))
    )
      ctx.addIssue({ code: 'custom', message: 'Simulation attempt binding mismatch' });
    if (
      detail.timeline.some(
        (entry, index) => entry.runRef !== detail.run.id || entry.sequence !== index + 1,
      )
    )
      ctx.addIssue({ code: 'custom', message: 'Timeline sequence mismatch' });
    if (
      detail.receipt &&
      (detail.attempt?.state !== 'PAID' ||
        detail.run.outcome !== 'PAID' ||
        detail.receipt.attemptRef !== detail.attempt.id ||
        detail.receipt.runRef !== detail.run.id)
    )
      ctx.addIssue({ code: 'custom', message: 'Receipt requires paid simulation' });
    if (
      detail.recovery &&
      (detail.recovery.attemptRef !== detail.attempt?.id ||
        detail.recovery.intentRef !== detail.attempt?.intentRef)
    )
      ctx.addIssue({ code: 'custom', message: 'Recovery binding mismatch' });
  });
export const simulationListSchema = z
  .object({ ...scopeSchema.shape, simulations: z.array(simulationDetailSchema).max(50) })
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.simulations.some(
        (v) => v.sessionId !== data.sessionId || v.generation !== data.generation,
      )
    )
      ctx.addIssue({ code: 'custom', message: 'Simulation list scope mismatch' });
  });
export const simulatorEventSchema = z
  .object({
    runRef: ref,
    attemptRef: ref,
    step: z.number().int().nonnegative().max(1),
    expectedVersion: z.number().int().positive(),
    fixtureVersion: z.literal('simulator-1'),
  })
  .strict();
export type SimulationDetail = z.infer<typeof simulationDetailSchema>;
export type SimulationRun = z.infer<typeof simulationRunSchema>;
export type SimulationLeg = z.infer<typeof simulationLegSchema>;
