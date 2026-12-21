import { randomBytes, randomUUID } from 'node:crypto';
import {
  assessmentSchema,
  approvalSchema,
  intentSchema,
  type Scope,
} from '../../../packages/contracts/core.ts';
import {
  assessRequestSchema,
  confirmRequestSchema,
  reviewSchema,
  reviewResponseSchema,
  type Review,
  type ReviewResponse,
} from '../../../packages/contracts/review.ts';
import { parseThaiQr, parserVersion } from '../../../packages/domain/thai-qr.ts';
import {
  bindQuote,
  canonicalJson,
  compareQuotes,
  digest,
  validateQuote,
} from '../../../packages/domain/quotes.ts';
import { quantity, unitsOf } from '../../../packages/domain/quantities.ts';
import { initialClock } from '../../../packages/fixtures/financial.ts';
import { merchantQr, qrFixtureVersion } from '../../../packages/fixtures/qr.ts';
import { DomainError, idempotent, readBalances, type Context } from './financial-store.ts';

const id = (prefix: string) => `${prefix}_${randomUUID()}`;
export async function reviewTime(context: Context) {
  const result = await context.client.query('SELECT clock_timestamp() AS time');
  return new Date(
    result.rows[0].time.getTime() +
      Math.max(0, Date.parse(context.clock) - Date.parse(initialClock)),
  ).toISOString();
}
const params = (scope: Scope) => [scope.sessionId, scope.generation];
export async function readLatestReview(context: Context) {
  const row = await context.client.query(
    'SELECT r.snapshot,a.payload AS approval FROM qr_reviews r LEFT JOIN simulation_approvals a ON (a.session_id=r.session_id AND a.generation=r.generation AND a.id=r.approval_ref) WHERE r.session_id=$1 AND r.generation=$2 AND NOT r.superseded ORDER BY r.ordinal DESC LIMIT 1',
    params(context.scope),
  );
  return reviewResponseSchema.parse({
    review: row.rows[0]?.snapshot ?? null,
    approval: row.rows[0]?.approval ?? null,
    serverTime: await reviewTime(context),
  });
}
async function currentResponse(context: Context, result: ReviewResponse) {
  return reviewResponseSchema.parse({ ...result, serverTime: await reviewTime(context) });
}
export async function assessQr(context: Context, input: unknown) {
  const body = assessRequestSchema.parse(input);
  if (body.generation !== context.scope.generation) throw new DomainError('STALE_GENERATION');
  return currentResponse(
    context,
    await idempotent(context, 'assess-qr-v1', body.key, body, async () => {
      const time = await reviewTime(context),
        expiresAt = new Date(Date.parse(time) + 120000).toISOString();
      let old: Review | null = null;
      if (body.replacesReviewRef) {
        const row = await context.client.query(
          'SELECT snapshot,approval_ref,superseded FROM qr_reviews WHERE session_id=$1 AND generation=$2 AND id=$3',
          [...params(context.scope), body.replacesReviewRef],
        );
        if (!row.rowCount || row.rows[0].approval_ref || row.rows[0].superseded)
          throw new DomainError('REVIEW_CHANGED');
        old = reviewSchema.parse(row.rows[0].snapshot);
        if (old.assessment.qrDigest !== digest(body.qr) || !old.intent)
          throw new DomainError('REVIEW_CHANGED');
        await context.client.query(
          'UPDATE qr_reviews SET superseded=true WHERE session_id=$1 AND generation=$2 AND id=$3',
          [...params(context.scope), old.id],
        );
      }
      const facts = parseThaiQr(body.qr),
        eligible = facts.status === 'VALID' && body.qr === merchantQr;
      const evidence = [
        {
          id: id('parser'),
          kind: 'parser',
          origin: 'parser',
          reference: parserVersion,
          observedAt: time,
          expiresAt,
          fixtureVersion: null,
        },
      ];
      const assessment = assessmentSchema.parse({
        ...context.scope,
        id: id('assessment'),
        qrDigest: digest(body.qr),
        parserVersion,
        parserStatus: facts.status,
        scheme: facts.accountType === 'unknown' ? 'UNKNOWN' : 'PROMPTPAY',
        accountType: facts.accountType,
        merchantDisplayName: eligible
          ? 'Atlas Demo Café (fictional fixture)'
          : 'Merchant identity unavailable',
        merchantAmount: facts.amountMinor ? quantity('fiat:THB', facts.amountMinor) : null,
        eligibility: eligible
          ? 'ELIGIBLE'
          : facts.accountType === 'personal'
            ? 'INELIGIBLE'
            : 'UNKNOWN',
        evidence: [
          ...evidence,
          ...(eligible
            ? [
                {
                  id: id('registry'),
                  kind: 'test_fixture',
                  origin: 'simulation',
                  reference: 'fictional_merchant_registry',
                  observedAt: time,
                  expiresAt,
                  fixtureVersion: qrFixtureVersion,
                },
              ]
            : []),
        ],
        expiresAt,
      });
      await context.client.query(
        'INSERT INTO merchant_assessments(session_id,generation,id,payload) VALUES($1,$2,$3,$4)',
        [...params(context.scope), assessment.id, assessment],
      );
      const intent = eligible
        ? intentSchema.parse({
            ...context.scope,
            id: old?.intent?.id ?? id('intent'),
            assessmentRef: assessment.id,
            merchantAmount: assessment.merchantAmount,
            version: (old?.intent?.version ?? 0) + 1,
            state: 'QUOTED',
            createdAt: old?.intent?.createdAt ?? time,
          })
        : null;
      if (intent)
        await context.client.query(
          'INSERT INTO payment_intents(session_id,generation,id,assessment_ref,version,state,payload) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(session_id,generation,id) DO UPDATE SET assessment_ref=excluded.assessment_ref,version=excluded.version,state=excluded.state,payload=excluded.payload',
          [
            ...params(context.scope),
            intent.id,
            intent.assessmentRef,
            intent.version,
            intent.state,
            intent,
          ],
        );
      const balances = await readBalances(context);
      const wallet = balances.balances.find(
        (b) => b.accountRef === 'source_wallet' && b.assetId === 'fixture:usdc',
      );
      const candidates = intent
        ? [
            { principal: '44750000', fee: '250000', total: '45000000' },
            { principal: '45250000', fee: '500000', total: '45750000' },
          ].map((r) =>
            bindQuote({
              ...context.scope,
              id: id('quote'),
              intentRef: intent.id,
              assessmentRef: assessment.id,
              sourceAccountRef: 'source_wallet',
              merchantAmount: intent.merchantAmount,
              sourcePrincipal: quantity('fixture:usdc', r.principal),
              totalSourceDebit: quantity('fixture:usdc', r.total),
              fees: [
                {
                  name: 'Illustrative conversion fee',
                  amount: quantity('fixture:usdc', r.fee),
                  includedInTotal: true,
                },
              ],
              feeCompleteness: 'COMPLETE',
              additionalCharges: [],
              pricingStatus: 'ILLUSTRATIVE',
              executable: false,
              createdAt: time,
              expiresAt,
              evidence: assessment.evidence.filter((e) => e.origin === 'simulation'),
              limitations: [
                'NO_LIVE_SETTLEMENT',
                'INVENTED_PRICE',
                'T3_NOT_CHECKED',
                'ISOLATED_SIMULATION_ONLY',
              ],
            }),
          )
        : [];
      const quotes = candidates
        .filter((q) => wallet && unitsOf(wallet.available) >= unitsOf(q.totalSourceDebit))
        .sort((a, b) => compareQuotes(a, b, time));
      for (const quote of quotes)
        await context.client.query(
          'INSERT INTO route_quotes(session_id,generation,id,intent_ref,funding_ref,route_digest,expires_at,snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
          [
            ...params(context.scope),
            quote.id,
            quote.intentRef,
            quote.sourceAccountRef,
            quote.routeDigest,
            quote.expiresAt,
            quote,
          ],
        );
      const review = reviewSchema.parse({
        ...context.scope,
        id: id('review'),
        fixtureVersion: qrFixtureVersion,
        assessment,
        intent,
        quotes,
        reason: eligible
          ? quotes.length
            ? 'FICTIONAL_MERCHANT_ONLY'
            : 'INSUFFICIENT_AVAILABLE_FUNDS'
          : facts.status === 'VALID'
            ? 'MERCHANT_ELIGIBILITY_UNKNOWN'
            : facts.reason,
        nonce: randomBytes(32).toString('hex'),
        createdAt: time,
        expiresAt,
        policy: 'NOT_CHECKED',
        execution: 'UNAVAILABLE',
      });
      await context.client.query(
        'INSERT INTO qr_reviews(session_id,generation,id,intent_ref,snapshot,created_at) VALUES($1,$2,$3,$4,$5,$6)',
        [...params(context.scope), review.id, intent?.id ?? null, review, time],
      );
      return reviewResponseSchema.parse({ review, approval: null, serverTime: time });
    }),
  );
}
export async function confirmReview(context: Context, input: unknown) {
  const body = confirmRequestSchema.parse(input);
  if (body.generation !== context.scope.generation) throw new DomainError('STALE_GENERATION');
  return currentResponse(
    context,
    await idempotent(context, 'confirm-review-v1', body.key, body, async () => {
      const row = await context.client.query(
        'SELECT snapshot,superseded,approval_ref FROM qr_reviews WHERE session_id=$1 AND generation=$2 AND id=$3',
        [...params(context.scope), body.reviewRef],
      );
      if (!row.rowCount || row.rows[0].superseded || row.rows[0].approval_ref)
        throw new DomainError('REVIEW_CHANGED');
      const review = reviewSchema.parse(row.rows[0].snapshot),
        time = await reviewTime(context);
      if (time >= review.expiresAt) throw new DomainError('QUOTE_EXPIRED');
      const intent = review.intent;
      if (
        !intent ||
        review.assessment.eligibility !== 'ELIGIBLE' ||
        review.nonce !== body.nonce ||
        intent.version !== body.intentVersion
      )
        throw new DomainError('REVIEW_CHANGED');
      const current = await context.client.query(
        'SELECT version,payload FROM payment_intents WHERE session_id=$1 AND generation=$2 AND id=$3',
        [...params(context.scope), intent.id],
      );
      if (
        !current.rowCount ||
        current.rows[0].version !== intent.version ||
        canonicalJson(current.rows[0].payload) !== canonicalJson(intent)
      )
        throw new DomainError('REVIEW_CHANGED');
      const quote = review.quotes.find((q) => q.id === body.quoteRef);
      if (!quote || quote.routeDigest !== body.routeDigest) throw new DomainError('QUOTE_CHANGED');
      try {
        validateQuote(quote, time);
      } catch {
        throw new DomainError('QUOTE_CHANGED');
      }
      const persisted = await context.client.query(
        'SELECT snapshot FROM route_quotes WHERE session_id=$1 AND generation=$2 AND id=$3',
        [...params(context.scope), quote.id],
      );
      if (!persisted.rowCount || canonicalJson(persisted.rows[0].snapshot) !== canonicalJson(quote))
        throw new DomainError('QUOTE_CHANGED');
      if (
        quote.evidence.some((e) => e.expiresAt && e.expiresAt <= time) ||
        review.assessment.expiresAt <= time
      )
        throw new DomainError('QUOTE_EXPIRED');
      const balances = await readBalances(context),
        wallet = balances.balances.find(
          (b) => b.accountRef === quote.sourceAccountRef && b.assetId === 'fixture:usdc',
        );
      if (!wallet || unitsOf(wallet.available) < unitsOf(quote.totalSourceDebit))
        throw new DomainError('INSUFFICIENT_AVAILABLE_FUNDS');
      const approval = approvalSchema.parse({
        ...context.scope,
        id: id('approval'),
        intentRef: intent.id,
        intentVersion: intent.version,
        quoteRef: quote.id,
        routeDigest: quote.routeDigest,
        nonce: review.nonce,
        expiresAt: review.expiresAt,
        confirmedAt: time,
        authority: 'SIMULATION_ONLY',
        consumedAt: null,
      });
      await context.client.query(
        'INSERT INTO simulation_approvals(session_id,generation,id,quote_ref,nonce,payload) VALUES($1,$2,$3,$4,$5,$6)',
        [...params(context.scope), approval.id, approval.quoteRef, approval.nonce, approval],
      );
      await context.client.query(
        'UPDATE qr_reviews SET approval_ref=$4 WHERE session_id=$1 AND generation=$2 AND id=$3',
        [...params(context.scope), review.id, approval.id],
      );
      // Deliberately no journal, reservation, attempt or outbox mutation in Phase 3.
      return reviewResponseSchema.parse({ review, approval, serverTime: time });
    }),
  );
}
