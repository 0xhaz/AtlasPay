import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  approvalSchema,
  evidenceSchema,
  fiatMoneySchema,
  tokenMoneySchema,
  agentReportSchema,
  balanceSchema,
} from '../packages/contracts/core.ts';
import { contractExamples } from '../packages/fixtures/contract-examples.ts';
import {
  addQuantities,
  divideRounded,
  quantity,
  toDisplayMoney,
  valueAtRate,
} from '../packages/domain/quantities.ts';
import {
  bindQuote,
  canonicalJson,
  compareQuotes,
  validateQuote,
} from '../packages/domain/quotes.ts';
import { createFinancialFixtures, initialClock } from '../packages/fixtures/financial.ts';

const scope = {
  sessionId: '00000000-0000-4000-8000-000000000001',
  generation: 1,
  environment: 'simulation' as const,
};
const fixtures = createFinancialFixtures(scope);
test('canonical fiat and token contracts enforce asset decimals, integral strings and bounds', () => {
  assert.equal(
    fiatMoneySchema.safeParse({ currency: 'MYR', minor: '100', exponent: 6 }).success,
    false,
  );
  assert.equal(
    fiatMoneySchema.safeParse({ currency: 'USDC', minor: '100', exponent: 2 }).success,
    false,
  );
  assert.equal(
    tokenMoneySchema.safeParse({ assetId: 'fixture:usdc', atomic: '1', decimals: 2 }).success,
    false,
  );
  for (const atomic of ['-1', '01', '1.5', '1e6', '1'.repeat(79)])
    assert.equal(
      tokenMoneySchema.safeParse({ assetId: 'fixture:usdc', atomic, decimals: 6 }).success,
      false,
    );
  assert.equal(
    tokenMoneySchema.parse({ assetId: 'fixture:usdc', atomic: '9'.repeat(78), decimals: 6 }).atomic
      .length,
    78,
  );
});
test('exact sums, cross-asset rejection and micros survive presentation formatting', () => {
  assert.deepEqual(
    addQuantities(quantity('fixture:usdc', '9007199254740993'), quantity('fixture:usdc', '7')),
    quantity('fixture:usdc', '9007199254741000'),
  );
  assert.throws(
    () => addQuantities(quantity('fiat:MYR', '100'), quantity('fiat:THB', '100')),
    /ASSET_MISMATCH/,
  );
  assert.deepEqual(toDisplayMoney(quantity('fixture:usdc', '426000001')), {
    currency: 'USDC',
    minor: '426000001',
    exponent: 6,
  });
  assert.deepEqual(toDisplayMoney(quantity('fixture:usdc', '426000000')), {
    currency: 'USDC',
    minor: '42600',
    exponent: 2,
  });
});
test('rational rates and explicit rounding never use binary floating point', () => {
  assert.equal(divideRounded(5n, 2n, 'down'), 2n);
  assert.equal(divideRounded(5n, 2n, 'up'), 3n);
  assert.equal(divideRounded(5n, 2n, 'half-up'), 3n);
  assert.deepEqual(
    valueAtRate(quantity('fixture:usdc', '45000000'), 'fiat:MYR', {
      numerator: '44',
      denominator: '10',
      rounding: 'half-up',
    }),
    quantity('fiat:MYR', '19800'),
  );
  assert.throws(() => divideRounded(1n, 0n, 'down'));
  for (let numerator = 0n; numerator < 250n; numerator++)
    for (let denominator = 1n; denominator < 15n; denominator++) {
      const down = divideRounded(numerator, denominator, 'down'),
        up = divideRounded(numerator, denominator, 'up');
      assert.ok(
        down * denominator <= numerator && up * denominator >= numerator && up - down <= 1n,
      );
    }
});
test('fixtures repeat exactly and retain real-integration and parser limitations', () => {
  assert.deepEqual(createFinancialFixtures(scope), fixtures);
  assert.equal(fixtures.definitions.length, 6);
  assert.equal(fixtures.definitions.find((s) => s.id === 'S03')!.requiresRealT3ForAcceptance, true);
  assert.equal(fixtures.assessments[0].parserStatus, 'NOT_VALIDATED');
  assert.ok(
    fixtures.quotes.every(
      (q) => q.executable === false && q.evidence.every((e) => e.origin === 'simulation'),
    ),
  );
});
test('route costs include fees once, compare identical obligations and reject stale/tampered data', () => {
  const [a, b] = fixtures.quotes;
  assert.equal(validateQuote(a, initialClock).totalSourceDebit.atomic, '45000000');
  assert.equal(validateQuote(b, initialClock).totalSourceDebit.atomic, '45750000');
  assert.equal(compareQuotes(a, b, initialClock), -1);
  assert.throws(() => validateQuote(a, a.expiresAt), /QUOTE_EXPIRED/);
  assert.throws(
    () =>
      validateQuote(
        { ...a, totalSourceDebit: { ...a.totalSourceDebit, atomic: '45250000' } },
        initialClock,
      ),
    /QUOTE_CHANGED/,
  );
  const { routeDigest: _digest, ...body } = a;
  assert.ok(_digest);
  assert.throws(
    () =>
      validateQuote(
        bindQuote({ ...body, totalSourceDebit: { ...a.totalSourceDebit, atomic: '45250000' } }),
        initialClock,
      ),
    /FEE_TOTAL_MISMATCH/,
  );
  assert.throws(
    () => validateQuote(bindQuote({ ...body, feeCompleteness: 'UNKNOWN' }), initialClock),
    /INCOMPLETE_COST/,
  );
  assert.throws(
    () =>
      compareQuotes(
        a,
        bindQuote({
          ...body,
          id: 'other',
          merchantAmount: { currency: 'THB', minor: '1', exponent: 2 },
        }),
        initialClock,
      ),
    /OBLIGATION_OR_ASSET_MISMATCH/,
  );
});
test('canonical serialization ignores object insertion order and preserves array order', () => {
  assert.equal(
    canonicalJson({ b: 1, a: { y: 2, x: 3 } }),
    canonicalJson({ a: { x: 3, y: 2 }, b: 1 }),
  );
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
  for (const value of [undefined, NaN, Infinity, 1.5, 1n, new Date()])
    assert.throws(() => canonicalJson(value), /NON_CANONICAL_JSON/);
  assert.throws(
    () => validateQuote(fixtures.quotes[0], '2026-11-26T00:00:30+00:00'),
    /INVALID_QUOTE_TIME/,
  );
});
test('fixtures cannot masquerade as T3 evidence or live spending approval', () => {
  const evidence = fixtures.quotes[0].evidence[0];
  assert.equal(evidenceSchema.safeParse({ ...evidence, origin: 't3_live' }).success, false);
  assert.equal(
    approvalSchema.safeParse({
      ...scope,
      id: 'approval',
      intentRef: 'intent',
      intentVersion: 1,
      quoteRef: 'quote',
      routeDigest: fixtures.quotes[0].routeDigest,
      nonce: '0123456789abcdef',
      expiresAt: fixtures.quotes[0].expiresAt,
      confirmedAt: initialClock,
      authority: 'LIVE',
      consumedAt: null,
    }).success,
    false,
  );
  assert.equal(
    agentReportSchema.safeParse({
      ...scope,
      runId: 'run',
      workflow: 'readiness',
      generatedAt: initialClock,
      modelId: 'fixture:model',
      promptVersion: 'v1',
      findings: [],
      proposedActions: [{ type: 'EXECUTE_PAYMENT', reference: 'intent', requiresUserReview: true }],
      limitations: [],
    }).success,
    false,
  );
});
test('balance contracts reject asset mixing, double-counted pending and inconsistent totals', () => {
  const balance = contractExamples.Balance;
  assert.equal(
    balanceSchema.safeParse({ ...balance, pending: quantity('fiat:MYR', '1') }).success,
    false,
  );
  assert.equal(
    balanceSchema.safeParse({ ...balance, confirmed: quantity('fixture:usdc', '451000000') })
      .success,
    false,
  );
  assert.equal(balanceSchema.safeParse(balance).success, true);
});
