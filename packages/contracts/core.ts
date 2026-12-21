import { z } from 'zod';

export const integerStringSchema = z.string().regex(/^(0|[1-9]\d{0,77})$/);
export const positiveIntegerStringSchema = integerStringSchema.refine(
  (value) => BigInt(value) > 0n,
);
export const assetIdSchema = z.enum(['fixture:usdc', 'fiat:MYR', 'fiat:THB']);
export const fiatMoneySchema = z
  .object({ currency: z.enum(['MYR', 'THB']), minor: integerStringSchema, exponent: z.literal(2) })
  .strict();
export const tokenMoneySchema = z
  .object({
    assetId: z.literal('fixture:usdc'),
    atomic: integerStringSchema,
    decimals: z.literal(6),
  })
  .strict();
export const quantitySchema = z.union([fiatMoneySchema, tokenMoneySchema]);
export const scopeSchema = z
  .object({
    sessionId: z.uuid(),
    generation: z.number().int().positive(),
    environment: z.literal('simulation'),
  })
  .strict();
const ref = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z0-9:_-]+$/);
const timestamp = z.iso.datetime({ precision: 3 });
export const sessionSchema = z
  .object({
    id: z.uuid(),
    csrfToken: z.string().regex(/^[a-f0-9]{64}$/),
    expiresAt: timestamp,
    generation: z.number().int().positive(),
  })
  .strict();
export const evidenceSchema = z
  .object({
    id: ref,
    kind: z.enum(['parser', 'provider', 'test_fixture', 'application']),
    origin: z.enum(['simulation', 'parser', 't3_live', 'ai_live', 'application']),
    reference: ref,
    observedAt: timestamp,
    expiresAt: timestamp.nullable(),
    fixtureVersion: ref.nullable(),
  })
  .strict()
  .superRefine((e, ctx) => {
    if ((e.kind === 'application') !== (e.origin === 'application'))
      ctx.addIssue({ code: 'custom', message: 'Application provenance mismatch.' });
    if ((e.origin === 'simulation') !== (e.kind === 'test_fixture'))
      ctx.addIssue({
        code: 'custom',
        message: 'Fixture evidence must retain simulation provenance.',
      });
    if (e.origin === 'simulation' && !e.fixtureVersion)
      ctx.addIssue({ code: 'custom', message: 'Fixture version required.' });
    if ((e.origin === 'parser') !== (e.kind === 'parser'))
      ctx.addIssue({ code: 'custom', message: 'Parser provenance mismatch.' });
    if (e.expiresAt && e.expiresAt <= e.observedAt)
      ctx.addIssue({ code: 'custom', message: 'Evidence expiry must follow observation.' });
  });
export const tripSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    personaRef: ref,
    destination: z.literal('TH'),
    city: z.literal('Bangkok'),
    durationDays: z.number().int().positive(),
    startsAt: timestamp,
    budget: fiatMoneySchema,
    preferencesVersion: z.number().int().positive(),
    fixtureVersion: ref,
  })
  .strict();
export const fundingAccountSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    type: z.enum(['wallet', 'bank', 'card', 'conversion']),
    assetId: assetIdSchema,
    name: z.string().min(1).max(80),
    maskedRef: z.string().max(80),
    fixtureVersion: ref,
  })
  .strict();
export const balanceSchema = z
  .object({
    ...scopeSchema.shape,
    accountRef: ref,
    assetId: assetIdSchema,
    confirmed: quantitySchema,
    available: quantitySchema,
    pending: quantitySchema,
    reserved: quantitySchema,
    underRecovery: quantitySchema,
    observedAt: timestamp,
    fixtureVersion: ref,
  })
  .strict()
  .superRefine((balance, ctx) => {
    const values = [
      balance.confirmed,
      balance.available,
      balance.pending,
      balance.reserved,
      balance.underRecovery,
    ];
    if (
      values.some(
        (value) =>
          ('atomic' in value ? value.assetId : `fiat:${value.currency}`) !== balance.assetId,
      )
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Balance quantities must match their account asset.',
      });
    const units = (value: z.infer<typeof quantitySchema>) =>
      BigInt('atomic' in value ? value.atomic : value.minor);
    if (
      units(balance.confirmed) !==
      units(balance.available) + units(balance.reserved) + units(balance.underRecovery)
    )
      ctx.addIssue({
        code: 'custom',
        message:
          'Confirmed balance excludes pending and must reconcile to its held/spendable categories.',
      });
  });
export const assessmentSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    qrDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    parserVersion: z.enum(['not_implemented', 'thai-bill-ascii-1']),
    parserStatus: z.enum(['NOT_VALIDATED', 'VALID', 'INVALID', 'UNSUPPORTED']),
    scheme: z.enum(['PROMPTPAY', 'UNKNOWN']),
    accountType: z.enum(['merchant', 'personal', 'unknown']),
    merchantDisplayName: z.string().max(100),
    merchantAmount: fiatMoneySchema.nullable(),
    eligibility: z.enum(['ELIGIBLE', 'INELIGIBLE', 'UNKNOWN']),
    evidence: z.array(evidenceSchema),
    expiresAt: timestamp,
  })
  .strict();
export const intentSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    assessmentRef: ref,
    merchantAmount: fiatMoneySchema,
    version: z.number().int().positive(),
    state: z.enum([
      'DRAFT',
      'BLOCKED',
      'QUOTED',
      'FUNDING_PENDING',
      'SUBMITTED',
      'PAID',
      'REJECTED',
      'EXPIRED',
      'STATUS_UNKNOWN',
      'RECOVERY_REQUIRED',
    ]),
    createdAt: timestamp,
  })
  .strict();
export const quoteBodySchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    intentRef: ref,
    assessmentRef: ref,
    sourceAccountRef: ref,
    merchantAmount: fiatMoneySchema,
    sourcePrincipal: tokenMoneySchema,
    totalSourceDebit: tokenMoneySchema,
    fees: z.array(
      z
        .object({
          name: z.string().max(80),
          amount: tokenMoneySchema,
          includedInTotal: z.literal(true),
        })
        .strict(),
    ),
    feeCompleteness: z.enum(['COMPLETE', 'UNKNOWN']),
    additionalCharges: z.array(quantitySchema),
    pricingStatus: z.literal('ILLUSTRATIVE'),
    executable: z.literal(false),
    createdAt: timestamp,
    expiresAt: timestamp,
    evidence: z.array(evidenceSchema),
    limitations: z.array(z.string().max(100)),
  })
  .strict();
export const quoteSchema = quoteBodySchema
  .extend({ routeDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/) })
  .strict();
export const approvalSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    intentRef: ref,
    intentVersion: z.number().int().positive(),
    quoteRef: ref,
    routeDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    nonce: z.string().min(16).max(128),
    expiresAt: timestamp,
    confirmedAt: timestamp,
    authority: z.literal('SIMULATION_ONLY'),
    consumedAt: timestamp.nullable(),
  })
  .strict();
export const attemptStateSchema = z.enum([
  'AUTHORIZED',
  'FUNDING_PENDING',
  'READY_TO_SUBMIT',
  'SUBMITTED',
  'PAID',
  'REJECTED',
  'EXPIRED',
  'STATUS_UNKNOWN',
  'RECOVERY_REQUIRED',
]);
export const attemptSchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    intentRef: ref,
    approvalRef: ref,
    scenarioRunRef: ref,
    state: attemptStateSchema,
    version: z.number().int().positive(),
    createdAt: timestamp,
    evidence: z.array(evidenceSchema),
  })
  .strict();
export const recoverySchema = z
  .object({
    ...scopeSchema.shape,
    id: ref,
    intentRef: ref,
    attemptRef: ref,
    state: z.enum(['OPEN', 'INVESTIGATING', 'AWAITING_USER', 'RESOLVED']),
    fundsLocation: z.enum(['SOURCE', 'CONVERTED_AVAILABLE', 'CONVERTED_HELD', 'UNKNOWN']),
    amount: quantitySchema.nullable(),
    responsibleParty: z.literal('ATLASPAY_SIMULATOR'),
    nextAction: z.string().max(300),
    evidence: z.array(evidenceSchema),
  })
  .strict();
export const agentReportSchema = z
  .object({
    ...scopeSchema.shape,
    runId: ref,
    workflow: z.enum(['readiness', 'payment-assistance', 'recovery-assistance']),
    generatedAt: timestamp,
    modelId: z.string().min(1).max(120),
    promptVersion: ref,
    findings: z.array(
      z
        .object({
          code: ref,
          status: z.enum(['READY', 'ACTION_REQUIRED', 'UNKNOWN', 'UNSUPPORTED']),
          explanation: z.string().max(1000),
          evidenceRefs: z.array(ref),
        })
        .strict(),
    ),
    proposedActions: z.array(
      z
        .object({
          type: z.enum(['OPEN_TRIP', 'REVIEW_ROUTE', 'OPEN_RECOVERY', 'REVIEW_PREFERENCES']),
          reference: ref,
          requiresUserReview: z.literal(true),
        })
        .strict(),
    ),
    limitations: z.array(z.string().max(300)),
  })
  .strict();
export const scenarioIdSchema = z.enum(['S01', 'S02', 'S03', 'S04', 'S05', 'S06']);
export const scenarioDefinitionSchema = z
  .object({
    ...scopeSchema.shape,
    id: scenarioIdSchema,
    title: z.string(),
    merchantFixture: z.enum(['merchant', 'personal', 'malformed']),
    expectedOutcome: z.string(),
    policyFixture: z.enum(['ALLOW_DOUBLE', 'DENY_DOUBLE']),
    requiresRealT3ForAcceptance: z.boolean(),
    financialEvents: z.array(
      z
        .object({
          offsetSeconds: z.number().int().nonnegative(),
          type: z.enum([
            'CONVERSION_SUCCEEDED',
            'MERCHANT_PAID',
            'PAYMENT_STATUS_UNKNOWN',
            'MERCHANT_REJECTED',
          ]),
        })
        .strict(),
    ),
    provenance: z.literal('PLAN_FIXTURE_NOT_EXECUTION'),
  })
  .strict();
export const balancesResponseSchema = z
  .object({
    ...scopeSchema.shape,
    fixtureVersion: ref,
    logicalTime: timestamp,
    balances: z.array(balanceSchema),
  })
  .strict();
export const scenariosResponseSchema = z
  .object({
    ...scopeSchema.shape,
    fixtureVersion: ref,
    logicalTime: timestamp,
    executionImplemented: z.literal(true),
    definitions: z.array(scenarioDefinitionSchema),
    illustrativeQuotes: z.array(quoteSchema),
  })
  .strict();

export type Scope = z.infer<typeof scopeSchema>;
export type Quantity = z.infer<typeof quantitySchema>;
export type AssetId = z.infer<typeof assetIdSchema>;
export type RouteQuote = z.infer<typeof quoteSchema>;
export type Balance = z.infer<typeof balanceSchema>;
export type BalancesResponse = z.infer<typeof balancesResponseSchema>;
