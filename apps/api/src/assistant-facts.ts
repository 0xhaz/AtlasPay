import { latestPrivateCheck } from './private-service.ts';
import { reviewSchema, type Review } from '../../../packages/contracts/review.ts';
import {
  assistantFactSchema,
  type AssistantFact,
  type AgentRequest,
} from '../../../packages/contracts/assistant.ts';
import { digest } from '../../../packages/domain/quotes.ts';
import { formatMoney } from '../../../packages/domain/money.ts';
import { toDisplayMoney } from '../../../packages/domain/quantities.ts';
import { readWorkspace, DomainError, type Context } from './financial-store.ts';
import { readSimulation, scoped } from './simulation-store.ts';
import { readPreferences, preferenceIntent } from './assistant-preferences.ts';
import { reviewTime } from './review-store.ts';

export async function assistantSnapshot(
  context: Context,
  request: Pick<AgentRequest, 'workflow' | 'reviewRef' | 'paymentRef' | 'preferenceText'>,
) {
  const workspace = await readWorkspace(context),
    preferences = await readPreferences(context),
    now = new Date().toISOString();
  let review: Review | null = null;
  if (request.reviewRef) {
    const row = await context.client.query(
      'SELECT snapshot FROM qr_reviews WHERE session_id=$1 AND generation=$2 AND id=$3 AND NOT superseded',
      [...scoped(context.scope), request.reviewRef],
    );
    if (!row.rowCount) throw new DomainError('CONTEXT_NOT_OWNED');
    review = reviewSchema.parse(row.rows[0].snapshot);
  }
  let payment = null;
  if (request.paymentRef) {
    try {
      payment = await readSimulation(context, request.paymentRef);
    } catch {
      throw new DomainError('CONTEXT_NOT_OWNED');
    }
  }
  if (request.workflow === 'payment-assistance' && !review)
    throw new DomainError('CONTEXT_REQUIRED');
  if (request.workflow === 'recovery-assistance' && !payment)
    throw new DomainError('CONTEXT_REQUIRED');
  const intent = preferenceIntent(request.preferenceText);
  let expiresAt = new Date(Date.parse(now) + 60000).toISOString();
  const facts: Record<string, AssistantFact> = {};
  function fact(
    id: string,
    status: AssistantFact['status'],
    explanation: string,
    action: AssistantFact['action'] = null,
  ) {
    facts[id] = assistantFactSchema.parse({
      id,
      status,
      explanation,
      action,
      evidence: {
        id: `ev_${id}`,
        kind: 'application',
        origin: 'application',
        reference: id,
        observedAt: now,
        expiresAt,
        fixtureVersion: null,
      },
    });
  }
  fact(
    'SIMULATION_BOUNDARY',
    'UNKNOWN',
    'All financial amounts and payment outcomes are synthetic. No real funds moved.',
  );
  const privateCheck = await latestPrivateCheck(context);
  const privateFactRef = privateCheck ? 'PRIVATE_READINESS' : 'PRIVATE_UNAVAILABLE';
  if (
    privateCheck?.evidence &&
    privateCheck.expiresAt &&
    privateCheck.expiresAt > now &&
    ['ALLOW', 'DENY'].includes(privateCheck.status)
  ) {
    expiresAt = privateCheck.expiresAt < expiresAt ? privateCheck.expiresAt : expiresAt;
    fact(
      privateFactRef,
      privateCheck.status === 'ALLOW' ? 'READY' : 'ACTION_REQUIRED',
      `${privateCheck.origin === 't3_live' ? 'T3 testnet' : 'An injected private-policy test double'} returned ${privateCheck.status} for the fixed synthetic readiness policy. This is self-attested demo data, not verified identity, merchant acceptance or spending authority.`,
    );
    facts[privateFactRef].evidence = privateCheck.evidence;
  } else
    fact(
      privateFactRef,
      'UNKNOWN',
      privateCheck
        ? 'No current private readiness verdict is available in this session. The last check expired or failed; explicitly run a new Privacy Passport check.'
        : 'No private readiness check has passed in this browser session. Open Privacy Passport to review the synthetic testnet profile and explicitly request a check.',
    );
  fact(
    'TRIP',
    workspace.trip ? 'READY' : 'ACTION_REQUIRED',
    workspace.trip
      ? `Fictional Bangkok trip: ${workspace.trip.durationDays} days. Trip budget ${formatMoney(toDisplayMoney(workspace.trip.budget))} is a planning amount; no affordability or FX rate is verified.`
      : 'No trip is recorded. Add a supported demo trip before assessing readiness.',
    { type: 'OPEN_TRIP', reference: workspace.trip?.id ?? 'trip_missing' },
  );
  const wallet = workspace.balances.find((b) => b.accountRef === 'source_wallet');
  fact(
    'WALLET',
    wallet ? 'READY' : 'UNKNOWN',
    wallet
      ? `Fixture-USDC wallet: available ${formatMoney(toDisplayMoney(wallet.available))}; reserved ${formatMoney(toDisplayMoney(wallet.reserved))}; under recovery ${formatMoney(toDisplayMoney(wallet.underRecovery))}. Pending and other currencies are separate.`
      : 'The wallet balance is unavailable. No available amount is assumed.',
  );
  fact(
    'PRIVACY_SCOPE',
    'UNKNOWN',
    preferences.values.routePriority === 'MINIMUM_DISCLOSURE'
      ? 'Minimal disclosure is a planning preference. Route disclosure/privacy capability is unverified; it does not create consent or an eligibility result.'
      : 'Routes are compared by complete illustrative cost. No live privacy or settlement capability is verified.',
  );
  if (review) {
    fact(
      'MERCHANT',
      review.assessment.eligibility === 'ELIGIBLE' ? 'READY' : 'UNSUPPORTED',
      review.assessment.eligibility === 'ELIGIBLE'
        ? 'The supported QR matches the fictional merchant registry fixture only. Parser format/checksum does not establish live merchant registration or acceptance.'
        : `QR assessment is ${review.assessment.parserStatus.toLowerCase()}; account format is ${review.assessment.accountType}. No supported eligible merchant route is established.`,
      { type: 'REVIEW_ROUTE', reference: review.id },
    );
    const reviewNow = await reviewTime(context),
      current = reviewNow < review.expiresAt;
    fact(
      'QUOTES',
      current && review.quotes.length ? 'READY' : 'ACTION_REQUIRED',
      !current
        ? 'The review has expired. Assess again and explicitly review fresh prices before any simulation.'
        : review.quotes.length
          ? `Illustrative source totals, including fees: ${review.quotes.map((q) => formatMoney(toDisplayMoney(q.totalSourceDebit))).join(' and ')} for the same ${formatMoney(toDisplayMoney(review.quotes[0].merchantAmount))} obligation. Quotes cannot execute ordinary payments.`
          : 'No complete eligible illustrative route is available.',
      { type: 'REVIEW_ROUTE', reference: review.id },
    );
  }
  if (payment) {
    const state = payment.attempt?.state ?? payment.run.outcome ?? 'PENDING';
    fact(
      'PAYMENT_STATUS',
      payment.receipt ? 'READY' : payment.recovery ? 'ACTION_REQUIRED' : 'UNKNOWN',
      `Original local simulation status: ${state}. Scenario ${payment.run.scenarioId}; policy ${payment.run.policy} is not a real T3 result. Status comes from stored simulator evidence, not elapsed time.`,
      { type: 'OPEN_RECOVERY', reference: payment.run.id },
    );
    const recovery = payment.recovery;
    fact(
      'RECOVERY',
      recovery ? 'ACTION_REQUIRED' : 'UNKNOWN',
      recovery
        ? `PayRescue: ${recovery.fundsLocation === 'SOURCE' ? 'source fixture funds remain reserved' : 'converted THB remains held under recovery'}${recovery.amount ? ` (${formatMoney(toDisplayMoney(recovery.amount))})` : ''}. Accountable party: AtlasPay simulator. Inspect the original references and wait for reconciliation; no automatic refund or second payment.`
        : payment.receipt
          ? 'The simulator records a completed payment and a simulated receipt. There is no open recovery case and no live settlement confirmation.'
          : 'No recovery case is recorded yet. Do not infer success or release a pending reservation.',
      { type: 'OPEN_RECOVERY', reference: payment.run.id },
    );
  }
  const fingerprint = digest({
    trip: workspace.trip,
    balances: workspace.balances,
    preferences,
    review,
    payment,
    quoteStatus: facts.QUOTES?.status ?? null,
    privateCheck,
    privateFactStatus: facts[privateFactRef].status,
  });
  return {
    preferences,
    intent,
    facts,
    review,
    payment,
    fingerprint,
    expiresAt,
    createdAt: now,
    privateFactRef,
  };
}
export type AssistantSnapshot = Awaited<ReturnType<typeof assistantSnapshot>>;
export function workflowTools(workflow: AgentRequest['workflow'], proposal: boolean) {
  const tools =
    workflow === 'readiness'
      ? ['get_trip_context', 'get_authorized_balance_summary']
      : workflow === 'payment-assistance'
        ? ['assess_merchant', 'get_route_quotes']
        : ['get_owned_payment_status', 'get_recovery_summary'];
  return [...tools, ...(proposal ? ['prepare_preference_proposal'] : [])];
}
export const toolFacts: Record<string, string[]> = {
  get_trip_context: ['TRIP', 'PRIVACY_SCOPE'],
  get_authorized_balance_summary: ['WALLET'],
  check_private_eligibility: ['PRIVATE_UNAVAILABLE'],
  assess_merchant: ['MERCHANT'],
  get_route_quotes: ['QUOTES', 'WALLET'],
  get_owned_payment_status: ['PAYMENT_STATUS'],
  get_recovery_summary: ['RECOVERY'],
};
