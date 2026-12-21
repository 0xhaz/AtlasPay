'use client';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Clock3, RefreshCw, ShieldAlert } from 'lucide-react';
import type { Workspace } from '../../../packages/contracts/workspace.ts';
import type { Review } from '../../../packages/contracts/review.ts';
import type { SimulationDetail } from '../../../packages/contracts/simulation.ts';
import { formatMoney } from '../../../packages/domain/money.ts';
import { toDisplayMoney } from '../../../packages/domain/quantities.ts';
import { simulationClient } from '../lib/simulation-client.ts';
import { privacyClient } from '../lib/privacy-client.ts';
import type { PrivateCheck } from '../../../packages/contracts/privacy.ts';
import { Dialog } from './dialog';

const outcomeLabels: Record<string, string> = {
  PAID: 'Simulated paid',
  BLOCKED_NO_DEBIT: 'Personal QR blocked',
  DENIED_NO_DEBIT: 'Readiness denied',
  EXPIRED_REVIEW_REQUIRED: 'Review expired',
  STATUS_UNKNOWN: 'Outcome unknown',
  RECOVERY_REQUIRED: 'PayRescue open',
};
const money = (amount: Parameters<typeof toDisplayMoney>[0]) => formatMoney(toDisplayMoney(amount));
export function SimulationStatus({ detail }: { detail: SimulationDetail }) {
  const { run, attempt, quote, recovery, receipt } = detail;
  return (
    <div className="simulation-detail">
      <span className={`badge ${receipt ? 'green' : recovery ? 'orange' : 'blue'}`}>
        {run.outcome ? outcomeLabels[run.outcome] : 'Simulation in progress'}
      </span>
      <h3>{detail.assessment.merchantDisplayName}</h3>
      <p className="qr-hint">
        Simulation — no funds moved. These records describe synthetic balances only.
      </p>
      <dl className="qr-details">
        <div>
          <dt>Reviewed merchant obligation</dt>
          <dd>{quote ? money(quote.merchantAmount) : 'No supported obligation'}</dd>
        </div>
        <div>
          <dt>Reviewed source total</dt>
          <dd>{quote ? money(quote.totalSourceDebit) : 'No debit'}</dd>
        </div>
        <div>
          <dt>Attempt state</dt>
          <dd>{attempt?.state.replaceAll('_', ' ') ?? 'Blocked before attempt'}</dd>
        </div>
        <div>
          <dt>Policy evidence</dt>
          <dd>
            {run.policy === 'NOT_CHECKED'
              ? 'Not checked'
              : run.policy === 'ALLOW_DOUBLE'
                ? 'ALLOW · local test double'
                : run.policy === 'DENY_DOUBLE'
                  ? 'DENY · local test double'
                  : `${run.policy === 'ALLOW_T3' ? 'ALLOW' : 'DENY'} · saved T3 synthetic readiness`}
          </dd>
        </div>
        <div>
          <dt>External settlement</dt>
          <dd>Unavailable · simulator only</dd>
        </div>
      </dl>
      {detail.privateCheck && (
        <p className="qr-hint">
          Saved {detail.privateCheck.origin === 't3_live' ? 'T3 testnet' : 'injected test-double'}{' '}
          observation {detail.privateCheck.id}. Observed {detail.privateCheck.checkedAt}; expired at{' '}
          {detail.privateCheck.expiresAt}. This historical synthetic readiness observation does not
          prove current access or authorize spending.
        </p>
      )}
      {run.state === 'RUNNING' && (
        <div className="simulation-pending">
          <Clock3 size={20} />
          <p>
            The durable worker is processing fixture events. Status reads can resume after a reload.
            If the worker is stopped, this stays pending.
          </p>
        </div>
      )}
      {recovery && (
        <section className="payrescue" aria-label="PayRescue case">
          <span className="eyebrow">
            <ShieldAlert size={16} /> PAYRESCUE
          </span>
          <h4>
            {recovery.fundsLocation === 'SOURCE'
              ? 'Source funds are still reserved.'
              : 'Converted THB is held under recovery.'}
          </h4>
          <p>{recovery.nextAction}</p>
          <dl className="qr-details">
            <div>
              <dt>Last evidenced amount</dt>
              <dd>{recovery.amount ? money(recovery.amount) : 'Unknown'}</dd>
            </div>
            <div>
              <dt>Last funds location</dt>
              <dd>{recovery.fundsLocation.replaceAll('_', ' ')}</dd>
            </div>
            <div>
              <dt>Accountable party</dt>
              <dd>AtlasPay simulator</dd>
            </div>
          </dl>
          <p className="qr-hint">
            Case {recovery.id} · No refund is recorded. Another payment for this QR is blocked.
          </p>
        </section>
      )}
      {receipt && (
        <section className="simulation-receipt" aria-label="Simulated receipt">
          <span className="eyebrow">
            <Check size={16} /> SIMULATED RECEIPT
          </span>
          <h4>{money(receipt.merchantAmount)} · simulated paid</h4>
          <p>
            Total fixture source debit: {money(receipt.totalSourceDebit)}, including the reviewed
            fees.
          </p>
          <code>{receipt.id}</code>
          <p className="qr-hint">
            Fixture time {receipt.paidAt}. This is an AtlasPay simulator record with no live
            merchant or provider confirmation.
          </p>
        </section>
      )}
      <h4>Original payment timeline</h4>
      <ol className="simulation-timeline">
        {detail.timeline.map((entry) => (
          <li key={entry.id}>
            <span className="timeline-dot" />
            <div>
              <strong>{entry.type.replaceAll('_', ' ').toLowerCase()}</strong>
              <p>{entry.description}</p>
              <time dateTime={entry.occurredAt}>
                {new Date(entry.occurredAt).toLocaleTimeString('en-MY', {
                  timeZone: 'Asia/Kuala_Lumpur',
                  hour12: false,
                })}{' '}
                MYT · fixture clock
              </time>
            </div>
          </li>
        ))}
      </ol>
      <details className="qr-evidence">
        <summary>Original references and evidence</summary>
        <dl className="qr-details">
          <div>
            <dt>Run / scenario</dt>
            <dd>
              {run.id} / {run.scenarioId}
            </dd>
          </div>
          <div>
            <dt>Intent</dt>
            <dd>{attempt?.intentRef ?? 'None'}</dd>
          </div>
          <div>
            <dt>Attempt</dt>
            <dd>{attempt?.id ?? 'None'}</dd>
          </div>
          <div>
            <dt>Approval</dt>
            <dd>{run.approvalRef ?? 'None'}</dd>
          </div>
          <div>
            <dt>Quote</dt>
            <dd>{quote?.id ?? 'None'}</dd>
          </div>
        </dl>
        <code>{quote?.routeDigest}</code>
        {detail.legs.map((leg) => (
          <p key={leg.id}>
            {leg.kind}: {leg.state} · {leg.id}
          </p>
        ))}
        <p>
          {run.fixtureVersion} · settlement evidence uses local fixtures.
          {detail.privateCheck?.origin === 't3_live'
            ? ' Separate saved T3 readiness evidence is attached above.'
            : ' No live T3 readiness evidence is attached.'}
        </p>
      </details>
    </div>
  );
}
function useSimulationReads(workspace: Workspace, disabled: boolean, onChange?: () => void) {
  const [items, setItems] = useState<SimulationDetail[]>([]),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true);
  const active = useRef<AbortController | null>(null),
    revision = useRef(''),
    afterChange = useRef(onChange);
  useEffect(() => {
    afterChange.current = onChange;
  }, [onChange]);
  async function refresh() {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    try {
      const data = await simulationClient.list(workspace, controller.signal);
      if (controller.signal.aborted) return;
      const fingerprint = data.map((item) => `${item.run.id}:${item.run.version}`).join('|');
      setItems(data);
      setError('');
      setLoading(false);
      if (revision.current && fingerprint !== revision.current) afterChange.current?.();
      revision.current = fingerprint;
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : 'Status unavailable.');
        setLoading(false);
      }
    }
  }
  useEffect(() => {
    if (disabled) return;
    let timer: ReturnType<typeof setTimeout>;
    let closed = false;
    const poll = async () => {
      await refresh();
      if (!closed) timer = setTimeout(() => void poll(), 2000);
    };
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
      active.current?.abort();
    };
    // Workspace owner/generation/CSRF remounts the parent; read refreshes preserve the current selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);
  return { items, error, loading, refresh };
}
export function SimulatorPanel({
  workspace,
  review,
  approved,
  disabled,
  onBalancesChanged,
}: {
  workspace: Workspace;
  review: Review;
  approved: boolean;
  disabled: boolean;
  onBalancesChanged: () => void;
}) {
  const personal = review.assessment.accountType === 'personal';
  const {
    items,
    error: readError,
    loading,
    refresh,
  } = useSimulationReads(workspace, disabled, onBalancesChanged);
  const detail = items.find((item) => item.run.reviewRef === review.id);
  const [scenario, setScenario] = useState(personal ? 'S02' : 'S01'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [started, setStarted] = useState<SimulationDetail | null>(null),
    [consent, setConsent] = useState(false);
  const [savedCheck, setSavedCheck] = useState<PrivateCheck | null>(null),
    [useSavedCheck, setUseSavedCheck] = useState(false);
  const request = useRef<AbortController | null>(null),
    pending = useRef<{ signature: string; key: string } | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function start() {
    if (disabled || busy || !consent) return;
    const privateCheckRef = useSavedCheck ? savedCheck?.id : undefined;
    if (useSavedCheck && !privateCheckRef) return;
    const signature = `${review.id}:${scenario}:${privateCheckRef ?? 'fixture'}`;
    if (pending.current?.signature !== signature)
      pending.current = { signature, key: crypto.randomUUID() };
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const result = await simulationClient.start(workspace, controller.signal, {
        reviewRef: review.id,
        scenarioId: scenario,
        key: pending.current.key,
        ...(privateCheckRef ? { privateCheckRef } : {}),
      });
      if (controller.signal.aborted) return;
      setStarted(result);
      pending.current = null;
      onBalancesChanged();
      void refresh();
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : 'Scenario request failed.');
        void refresh();
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  async function readPrivateCheck() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const saved = await privacyClient.load(workspace, controller.signal);
      if (controller.signal.aborted) return;
      const result = saved.latest;
      if (
        !result ||
        !['ALLOW', 'DENY'].includes(result.status) ||
        !result.expiresAt ||
        Date.parse(result.expiresAt) <= Date.now()
      )
        throw new Error(
          'No fresh saved readiness result. Explicitly run a check in Privacy Passport.',
        );
      setSavedCheck(result);
      setUseSavedCheck(true);
      setConsent(false);
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(failure instanceof Error ? failure.message : 'Private status unavailable.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  if (!personal && !approved) return null;
  const current = detail ?? started;
  return (
    <section className="panel simulator-panel" aria-labelledby="simulator-title">
      <span className="eyebrow">LOCAL SCENARIO CONTROLS</span>
      <h3 id="simulator-title">Follow the payment lifecycle.</h3>
      <p>
        Run an isolated financial simulation with synthetic journal balances. Use a labeled policy
        test double, or explicitly attach a fresh saved readiness observation. No payment provider
        is connected.
      </p>
      {(error || readError) && (
        <div className="qr-warning" role="alert">
          {error || readError}
          <button
            className="button secondary"
            disabled={disabled || busy}
            onClick={() => void refresh()}
          >
            <RefreshCw size={15} /> Read saved status
          </button>
        </div>
      )}
      {current ? (
        <SimulationStatus detail={current} />
      ) : (
        <>
          <label className="qr-label" htmlFor="simulation-scenario">
            Choose a demo outcome
          </label>
          <select
            id="simulation-scenario"
            value={scenario}
            onChange={(event) => {
              setScenario(event.target.value);
              setConsent(false);
              setUseSavedCheck(false);
            }}
            disabled={disabled || busy || loading}
          >
            {(personal
              ? [['S02', 'S02 · Personal QR blocked']]
              : [
                  ['S01', 'S01 · Simulated paid (ALLOW double)'],
                  ['S03', 'S03 · Denied before funding (DENY double)'],
                  ['S04', 'S04 · Quote expiry fixture'],
                  ['S05', 'S05 · Unknown funding outcome'],
                  ['S06', 'S06 · Converted, merchant failed'],
                ]
            ).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          {!['S02', 'S04'].includes(scenario) && (
            <div className="privacy-actions">
              <button
                className="button secondary"
                disabled={disabled || busy || loading}
                onClick={() => void readPrivateCheck()}
              >
                Read saved private readiness
              </button>
              {savedCheck && (
                <label className="simulation-check">
                  <input
                    type="checkbox"
                    checked={useSavedCheck}
                    disabled={disabled || busy || loading}
                    onChange={(event) => {
                      setUseSavedCheck(event.target.checked);
                      setConsent(false);
                    }}
                  />
                  Attach saved {savedCheck.status} (
                  {savedCheck.origin === 't3_live' ? 'T3 testnet' : 'test double'}), expires{' '}
                  {new Date(savedCheck.expiresAt!).toLocaleTimeString()}.
                </label>
              )}
            </div>
          )}
          <p className="qr-hint">
            Events normally progress after 5 and 10 seconds while the worker runs. The expiry
            scenario deliberately tests review expiry before funding.
          </p>
          <label className="simulation-check">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
              disabled={disabled || busy || loading}
            />
            I want to run this local scenario using synthetic balances and{' '}
            {useSavedCheck ? 'the saved synthetic readiness observation' : 'a policy test double'}.
          </label>
          <button
            className="button primary"
            disabled={disabled || busy || loading || !consent}
            onClick={() => void start()}
          >
            {busy ? 'Starting…' : loading ? 'Restoring saved state…' : 'Start local simulation'}
            <ArrowRight size={17} />
          </button>
        </>
      )}
      <p className="qr-hint">
        After a paid, unknown or recovery outcome, this QR obligation cannot be submitted again. Use
        the original Activity record; reset or enter a fresh demo session to rehearse another
        outcome.
      </p>
    </section>
  );
}
export function SimulationActivity({
  workspace,
  disabled,
}: {
  workspace: Workspace;
  disabled: boolean;
}) {
  const { items, error, loading, refresh } = useSimulationReads(workspace, disabled),
    [selected, setSelected] = useState<string | null>(null);
  const detail = items.find((item) => item.run.id === selected);
  return (
    <section className="panel simulator-activity" aria-labelledby="simulated-payments-title">
      <div className="routes-heading">
        <div>
          <span className="eyebrow">PERSISTED SIMULATIONS</span>
          <h3 id="simulated-payments-title">Payments & PayRescue</h3>
          <p>
            Journal-backed local runs, separate from the preview history below. Simulation — no
            funds moved.
          </p>
        </div>
        <button className="button secondary" disabled={disabled} onClick={() => void refresh()}>
          <RefreshCw size={16} /> Refresh status
        </button>
      </div>
      {error && (
        <p className="qr-warning" role="alert">
          {error} Last loaded records may be out of date.
        </p>
      )}
      {!items.length && (
        <p className="qr-empty">
          {loading
            ? 'Loading saved simulations…'
            : 'No simulation runs yet. Assess a sample QR in Scan & pay to begin.'}
        </p>
      )}
      <div className="simulation-records">
        {items.map((item) => (
          <button
            className="simulation-record"
            key={item.run.id}
            onClick={() => setSelected(item.run.id)}
          >
            <span className="simulation-record-icon">
              {item.recovery ? (
                <ShieldAlert size={21} />
              ) : item.receipt ? (
                <Check size={21} />
              ) : (
                <Clock3 size={21} />
              )}
            </span>
            <span>
              <strong>{item.assessment.merchantDisplayName}</strong>
              <span>
                {item.run.scenarioId} ·{' '}
                {item.run.outcome ? outcomeLabels[item.run.outcome] : 'Simulation pending'}
              </span>
            </span>
            <span className="simulation-record-amount">
              {item.quote ? money(item.quote.merchantAmount) : 'No debit'}
              <ArrowRight size={16} />
            </span>
          </button>
        ))}
      </div>
      {detail && (
        <Dialog
          title={detail.recovery ? 'PayRescue · simulation' : 'Payment detail · simulation'}
          onClose={() => setSelected(null)}
        >
          <SimulationStatus detail={detail} />
        </Dialog>
      )}
    </section>
  );
}
