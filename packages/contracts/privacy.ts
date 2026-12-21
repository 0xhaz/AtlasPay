import { z } from 'zod';
import { scopeSchema, evidenceSchema } from './core.ts';
const ref = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z0-9:_-]+$/);
const time = z.iso.datetime({ precision: 3 });
export const privateCheckRequestSchema = z
  .object({
    generation: z.number().int().positive(),
    key: ref,
    acknowledgeSynthetic: z.literal(true),
  })
  .strict();
export const privatePredicatesSchema = z
  .object({
    adult: z.boolean(),
    kycCurrent: z.boolean(),
    documentCurrent: z.boolean(),
    residencySupported: z.boolean(),
  })
  .strict();
export const privateCheckSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    status: z.enum(['RUNNING', 'ALLOW', 'DENY', 'UNAVAILABLE']),
    origin: z.enum(['none', 't3_live', 'test_double']),
    synthetic: z.literal(true),
    createdAt: time,
    completedAt: time.nullable(),
    checkedAt: time.nullable(),
    expiresAt: time.nullable(),
    errorCode: z.string().max(80).nullable(),
    predicates: privatePredicatesSchema.nullable(),
    evidence: evidenceSchema.nullable(),
  })
  .strict()
  .superRefine((r, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
    const complete = ['ALLOW', 'DENY'].includes(r.status);
    if (complete !== Boolean(r.predicates && r.checkedAt && r.expiresAt && r.evidence))
      ctx.addIssue({ code: 'custom', message: 'Private verdict needs complete evidence' });
    if (
      complete &&
      r.predicates &&
      (r.status === 'ALLOW') !== Object.values(r.predicates).every(Boolean)
    )
      ctx.addIssue({ code: 'custom', message: 'Private verdict mismatch' });
    if (complete && r.origin === 'none')
      ctx.addIssue({ code: 'custom', message: 'Private verdict needs provider provenance' });
    if (r.origin === 't3_live' && r.evidence?.origin !== 't3_live')
      ctx.addIssue({ code: 'custom', message: 'Live private evidence mismatch' });
    if (r.origin === 'test_double' && r.evidence?.origin !== 'simulation')
      ctx.addIssue({ code: 'custom', message: 'Private double must retain fixture provenance' });
    if (r.expiresAt && r.checkedAt && r.expiresAt <= r.checkedAt)
      ctx.addIssue({ code: 'custom', message: 'Private evidence expiry mismatch' });
    if (complete) {
      if (!r.completedAt || r.errorCode) fail('Completed verdict cannot contain an error');
      if (
        r.evidence &&
        (r.evidence.reference !== r.id ||
          r.evidence.observedAt !== r.checkedAt ||
          r.evidence.expiresAt !== r.expiresAt)
      )
        fail('Private evidence binding mismatch');
      if (r.checkedAt && r.expiresAt && Date.parse(r.expiresAt) - Date.parse(r.checkedAt) > 60000)
        fail('Private verdict lifetime exceeds one minute');
      if (r.origin === 't3_live' && r.evidence?.kind !== 'provider')
        fail('Live verdict needs provider evidence');
      if (
        r.origin === 'test_double' &&
        (r.evidence?.kind !== 'test_fixture' || !r.evidence.fixtureVersion)
      )
        fail('Test verdict needs fixture evidence');
    } else {
      if (r.predicates || r.checkedAt || r.expiresAt || r.evidence || r.origin !== 'none')
        fail('Unavailable or running check cannot contain a verdict');
      if (r.status === 'RUNNING' && (r.completedAt || r.errorCode))
        fail('Running check is not complete');
      if (r.status === 'UNAVAILABLE' && (!r.completedAt || !r.errorCode))
        fail('Unavailable check needs an error');
    }
  });
export const privacyStateSchema = z
  .object({
    ...scopeSchema.shape,
    provider: z.enum(['not_configured', 'configured', 'test_double']),
    policyVersion: z.literal('atlaspay-policy-1'),
    synthetic: z.literal(true),
    latest: privateCheckSchema.nullable(),
    nextAvailableAt: time.nullable(),
    sessionDailyLimit: z.literal(5),
    sharedDailyLimit: z.literal(12),
    serverTime: time,
  })
  .strict()
  .superRefine((s, ctx) => {
    if (s.latest && (s.latest.sessionId !== s.sessionId || s.latest.generation !== s.generation))
      ctx.addIssue({ code: 'custom', message: 'Private state scope mismatch' });
  });
export type PrivateCheck = z.infer<typeof privateCheckSchema>;
export type PrivacyState = z.infer<typeof privacyStateSchema>;
