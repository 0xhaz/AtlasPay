import {
  assessmentSchema,
  scenarioDefinitionSchema,
  tripSchema,
  type Scope,
} from '../contracts/core.ts';
import { bindQuote, digest } from '../domain/quotes.ts';

export const financialFixtureVersion = 'atlaspay-demo-2';
export const initialClock = '2026-11-26T00:00:00.000Z';
export const fundingSeeds = [
  {
    id: 'source_wallet',
    type: 'wallet',
    assetId: 'fixture:usdc',
    name: 'Travel wallet',
    maskedRef: 'Fixture · 0042',
    opening: '450000000',
    pending: '0',
  },
  {
    id: 'source_bank',
    type: 'bank',
    assetId: 'fiat:MYR',
    name: 'MYR account',
    maskedRef: 'Demo account · 1088',
    opening: '53000',
    pending: '12000',
  },
  {
    id: 'source_card',
    type: 'card',
    assetId: 'fiat:MYR',
    name: 'Funding card',
    maskedRef: '•••• 4821',
    opening: '0',
    pending: '0',
  },
  {
    id: 'source_converted',
    type: 'conversion',
    assetId: 'fiat:THB',
    name: 'Converted fixture funds',
    maskedRef: 'Simulator only',
    opening: '0',
    pending: '0',
  },
] as const;
export const merchantFixtures = {
  merchant: {
    id: 'merchant_demo_cafe',
    payload: 'ATLASPAY|MERCHANT|DEMO_CAFE|THB|150000',
    accountType: 'merchant',
    eligibility: 'ELIGIBLE',
  },
  personal: {
    id: 'personal_demo',
    payload: 'ATLASPAY|PERSONAL|DEMO_ONLY',
    accountType: 'personal',
    eligibility: 'INELIGIBLE',
  },
  malformed: {
    id: 'malformed_demo',
    payload: 'ATLASPAY|INVALID',
    accountType: 'unknown',
    eligibility: 'UNKNOWN',
  },
} as const;
export function createFinancialFixtures(scope: Scope, clock = initialClock) {
  const expiresAt = new Date(Date.parse(clock) + 60000).toISOString();
  const evidence = [
    {
      id: 'ev_fixture_merchant',
      kind: 'test_fixture',
      origin: 'simulation',
      reference: 'fixture:merchant_demo_cafe',
      observedAt: clock,
      expiresAt,
      fixtureVersion: financialFixtureVersion,
    },
  ];
  const merchantAmount = { currency: 'THB', minor: '150000', exponent: 2 };
  const assessments = Object.entries(merchantFixtures).map(([key, fixture]) =>
    assessmentSchema.parse({
      ...scope,
      id: `assessment_${key}`,
      qrDigest: digest(fixture.payload),
      parserVersion: 'not_implemented',
      parserStatus: 'NOT_VALIDATED',
      scheme: key === 'malformed' ? 'UNKNOWN' : 'PROMPTPAY',
      accountType: fixture.accountType,
      merchantDisplayName: key === 'merchant' ? 'Demo Café' : 'Unsupported demo fixture',
      merchantAmount: key === 'merchant' ? merchantAmount : null,
      eligibility: fixture.eligibility,
      evidence,
      expiresAt,
    }),
  );
  const quotes = [
    ['a', '44750000', '250000'],
    ['b', '45250000', '500000'],
  ].map(([key, principal, fee]) =>
    bindQuote({
      ...scope,
      id: `quote_fixture_${key}`,
      intentRef: 'intent_fixture_cafe',
      assessmentRef: 'assessment_merchant',
      sourceAccountRef: 'source_wallet',
      merchantAmount,
      sourcePrincipal: { assetId: 'fixture:usdc', atomic: principal, decimals: 6 },
      totalSourceDebit: {
        assetId: 'fixture:usdc',
        atomic: (BigInt(principal) + BigInt(fee)).toString(),
        decimals: 6,
      },
      fees: [
        {
          name: 'Illustrative service fee',
          amount: { assetId: 'fixture:usdc', atomic: fee, decimals: 6 },
          includedInTotal: true,
        },
      ],
      feeCompleteness: 'COMPLETE',
      additionalCharges: [],
      pricingStatus: 'ILLUSTRATIVE',
      executable: false,
      createdAt: clock,
      expiresAt,
      evidence,
      limitations: ['NO_LIVE_QR_SETTLEMENT', 'ILLUSTRATIVE_PRICE', 'PARSER_NOT_IMPLEMENTED'],
    }),
  );
  const definitions = [
    {
      id: 'S01',
      title: 'Successful simulated payment',
      merchantFixture: 'merchant',
      expectedOutcome: 'PAID',
      policyFixture: 'ALLOW_DOUBLE',
      requiresRealT3ForAcceptance: true,
      financialEvents: [
        { offsetSeconds: 5, type: 'CONVERSION_SUCCEEDED' },
        { offsetSeconds: 10, type: 'MERCHANT_PAID' },
      ],
    },
    {
      id: 'S02',
      title: 'Unsupported personal QR',
      merchantFixture: 'personal',
      expectedOutcome: 'BLOCKED_NO_DEBIT',
      policyFixture: 'ALLOW_DOUBLE',
      requiresRealT3ForAcceptance: false,
      financialEvents: [],
    },
    {
      id: 'S03',
      title: 'Policy denial or revocation',
      merchantFixture: 'merchant',
      expectedOutcome: 'DENIED_NO_DEBIT',
      policyFixture: 'DENY_DOUBLE',
      requiresRealT3ForAcceptance: true,
      financialEvents: [],
    },
    {
      id: 'S04',
      title: 'Expired quote',
      merchantFixture: 'merchant',
      expectedOutcome: 'EXPIRED_REVIEW_REQUIRED',
      policyFixture: 'ALLOW_DOUBLE',
      requiresRealT3ForAcceptance: false,
      financialEvents: [],
    },
    {
      id: 'S05',
      title: 'Unknown payment, duplicate blocked',
      merchantFixture: 'merchant',
      expectedOutcome: 'STATUS_UNKNOWN',
      policyFixture: 'ALLOW_DOUBLE',
      requiresRealT3ForAcceptance: false,
      financialEvents: [{ offsetSeconds: 5, type: 'PAYMENT_STATUS_UNKNOWN' }],
    },
    {
      id: 'S06',
      title: 'Conversion succeeds, merchant fails',
      merchantFixture: 'merchant',
      expectedOutcome: 'RECOVERY_REQUIRED',
      policyFixture: 'ALLOW_DOUBLE',
      requiresRealT3ForAcceptance: false,
      financialEvents: [
        { offsetSeconds: 5, type: 'CONVERSION_SUCCEEDED' },
        { offsetSeconds: 10, type: 'MERCHANT_REJECTED' },
      ],
    },
  ].map((definition) =>
    scenarioDefinitionSchema.parse({
      ...scope,
      ...definition,
      provenance: 'PLAN_FIXTURE_NOT_EXECUTION',
    }),
  );
  const trip = tripSchema.parse({
    ...scope,
    id: 'trip_bangkok',
    personaRef: 'traveler_demo_01',
    destination: 'TH',
    city: 'Bangkok',
    durationDays: 7,
    startsAt: clock,
    budget: { currency: 'THB', minor: '2000000', exponent: 2 },
    preferencesVersion: 1,
    fixtureVersion: financialFixtureVersion,
  });
  return { trip, assessments, quotes, definitions };
}
export const financialSeedManifest = {
  version: financialFixtureVersion,
  initialClock,
  fundingSeeds,
  merchantFixtures,
  scenarios: createFinancialFixtures({
    sessionId: '00000000-0000-4000-8000-000000000001',
    generation: 1,
    environment: 'simulation',
  }),
};
