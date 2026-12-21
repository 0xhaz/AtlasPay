import { z } from 'zod';
import {
  assessmentSchema,
  intentSchema,
  quoteSchema,
  approvalSchema,
  scopeSchema,
} from './core.ts';
const ref = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z0-9:_-]+$/);
export const assessRequestSchema = z
  .object({
    generation: z.number().int().positive(),
    key: ref,
    qr: z.string().min(1).max(1024),
    replacesReviewRef: ref.optional(),
  })
  .strict();
export const confirmRequestSchema = z
  .object({
    generation: z.number().int().positive(),
    key: ref,
    reviewRef: ref,
    intentVersion: z.number().int().positive(),
    quoteRef: ref,
    routeDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    nonce: z.string().min(16).max(128),
    confirmSimulation: z.literal(true),
  })
  .strict();
export const reviewSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    fixtureVersion: z.literal('qr-review-1'),
    assessment: assessmentSchema,
    reason: z.string().max(100),
    intent: intentSchema.nullable(),
    quotes: z.array(quoteSchema).max(2),
    nonce: z.string().min(16).max(128),
    createdAt: z.iso.datetime({ precision: 3 }),
    expiresAt: z.iso.datetime({ precision: 3 }),
    policy: z.literal('NOT_CHECKED'),
    execution: z.literal('UNAVAILABLE'),
  })
  .strict()
  .superRefine((r, ctx) => {
    const children = [r.assessment, ...(r.intent ? [r.intent] : []), ...r.quotes];
    if (
      children.some(
        (v) =>
          v.sessionId !== r.sessionId ||
          v.generation !== r.generation ||
          v.environment !== r.environment,
      )
    )
      ctx.addIssue({ code: 'custom', message: 'Review scope mismatch' });
    if (
      r.quotes.length &&
      (!r.intent ||
        r.assessment.eligibility !== 'ELIGIBLE' ||
        r.assessment.parserStatus !== 'VALID' ||
        r.assessment.parserVersion !== 'thai-bill-ascii-1')
    )
      ctx.addIssue({ code: 'custom', message: 'Blocked review cannot contain quotes' });
    if (
      r.intent &&
      (r.intent.assessmentRef !== r.assessment.id ||
        r.quotes.some(
          (q) =>
            q.intentRef !== r.intent!.id ||
            q.assessmentRef !== r.assessment.id ||
            q.merchantAmount.minor !== r.intent!.merchantAmount.minor ||
            q.merchantAmount.currency !== r.intent!.merchantAmount.currency ||
            q.expiresAt !== r.expiresAt,
        ))
    )
      ctx.addIssue({ code: 'custom', message: 'Review binding mismatch' });
    if (
      r.createdAt >= r.expiresAt ||
      r.assessment.expiresAt !== r.expiresAt ||
      (r.intent &&
        (r.assessment.merchantAmount?.minor !== r.intent.merchantAmount.minor ||
          r.assessment.merchantAmount?.currency !== r.intent.merchantAmount.currency))
    )
      ctx.addIssue({ code: 'custom', message: 'Review amount or expiry mismatch' });
  });
export const reviewResponseSchema = z
  .object({
    review: reviewSchema.nullable(),
    approval: approvalSchema.nullable(),
    serverTime: z.iso.datetime({ precision: 3 }),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.approval) {
      const review = r.review,
        approval = r.approval;
      const quote = review?.quotes.find((q) => q.id === approval.quoteRef);
      if (
        !review ||
        !quote ||
        approval.sessionId !== review.sessionId ||
        approval.generation !== review.generation ||
        approval.intentRef !== review.intent?.id ||
        approval.intentVersion !== review.intent?.version ||
        approval.routeDigest !== quote.routeDigest ||
        approval.nonce !== review.nonce ||
        approval.expiresAt !== review.expiresAt
      )
        ctx.addIssue({ code: 'custom', message: 'Approval binding mismatch' });
    }
  });
export type Review = z.infer<typeof reviewSchema>;
export type ReviewResponse = z.infer<typeof reviewResponseSchema>;
