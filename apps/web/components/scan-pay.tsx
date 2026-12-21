'use client';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Clock3, ScanLine, ShieldCheck } from 'lucide-react';
import type { Workspace } from '../../../packages/contracts/workspace.ts';
import type { ReviewResponse } from '../../../packages/contracts/review.ts';
import { qrSamples } from '../../../packages/fixtures/qr.ts';
import { formatMoney } from '../../../packages/domain/money.ts';
import { toDisplayMoney } from '../../../packages/domain/quantities.ts';
import { reviewRequest } from '../lib/review-client.ts';
import { QrCapture } from './qr-capture';
import { SimulatorPanel } from './simulation-status';
import { Dialog } from './dialog';

export function ScanPay({
  workspace,
  unavailable,
  onBalancesChanged,
}: {
  workspace: Workspace;
  unavailable: boolean;
  onBalancesChanged: () => void;
}) {
  const [qr, setQr] = useState(''),
    [result, setResult] = useState<ReviewResponse | null>(null),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [selected, setSelected] = useState(''),
    [reviewing, setReviewing] = useState(false),
    [checked, setChecked] = useState(false),
    [remaining, setRemaining] = useState(0);
  const controller = useRef<AbortController | null>(null),
    sequence = useRef({ value: 0 }),
    pending = useRef<{ signature: string; key: string } | null>(null),
    time = useRef<{ server: number; local: number } | null>(null);
  const review = result?.review,
    quote = review?.quotes.find((q) => q.id === selected);
  function accept(value: ReviewResponse) {
    time.current = { server: Date.parse(value.serverTime), local: performance.now() };
    setResult(value);
    setSelected('');
    setChecked(false);
    setReviewing(false);
    setRemaining(
      value.review
        ? Math.max(
            0,
            Math.ceil((Date.parse(value.review.expiresAt) - Date.parse(value.serverTime)) / 1000),
          )
        : 0,
    );
  }
  useEffect(() => {
    const lifecycle = sequence.current;
    const abort = new AbortController();
    controller.current = abort;
    reviewRequest(workspace, abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) {
          accept(value);
          setBusy(false);
        }
      })
      .catch((failure) => {
        if (!abort.signal.aborted) {
          setError(failure.message);
          setBusy(false);
        }
      });
    return () => {
      lifecycle.value++;
      abort.abort();
      controller.current?.abort();
    };
    // Reset generation/CSRF remounts this component; ordinary balance refreshes keep the review.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const timer = setInterval(() => {
      const origin = time.current;
      if (origin && review)
        setRemaining(
          Math.max(
            0,
            Math.ceil(
              (Date.parse(review.expiresAt) - origin.server - (performance.now() - origin.local)) /
                1000,
            ),
          ),
        );
    }, 1000);
    return () => clearInterval(timer);
  }, [review]);
  async function request(body?: object, confirm = false) {
    if (busy || unavailable) return;
    const signature = JSON.stringify({ body, confirm });
    if (body && pending.current?.signature !== signature)
      pending.current = { signature, key: crypto.randomUUID() };
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const current = ++sequence.current.value;
    setBusy(true);
    setError('');
    try {
      const value = await reviewRequest(
        workspace,
        abort.signal,
        body ? { ...body, key: pending.current!.key } : undefined,
        confirm,
      );
      if (current !== sequence.current.value || abort.signal.aborted) return;
      accept(value);
      pending.current = null;
    } catch (failure) {
      if (current === sequence.current.value && !abort.signal.aborted)
        setError(failure instanceof Error ? failure.message : 'Review failed.');
    } finally {
      if (current === sequence.current.value && !abort.signal.aborted) setBusy(false);
    }
  }
  function capture(text: string) {
    setQr(text);
    setResult(null);
    setSelected('');
    setRemaining(0);
    setReviewing(false);
    setChecked(false);
  }
  const blocked = busy || unavailable;
  return (
    <div className="scan-flow">
      <section className="scan-intro">
        <span className="eyebrow">
          <ScanLine size={16} /> MERCHANTAWARE · SMARTROUTE
        </span>
        <h2>Understand it. Then review it.</h2>
        <p>
          Assess a Thai merchant QR and compare complete illustrative costs before confirming a
          simulation review.
        </p>
        <span className="badge blue">Simulation — no funds moved</span>
      </section>
      <div className="scan-grid">
        <section className="panel qr-panel" aria-labelledby="capture-title">
          <span className="eyebrow">01 · CAPTURE</span>
          <h3 id="capture-title">Start with a QR</h3>
          <p>
            Supports a narrow domestic Thai bill-payment format with a fixed THB amount. Only the
            fictional merchant sample has demo eligibility.
          </p>
          <QrCapture key={blocked ? 'blocked' : 'ready'} disabled={blocked} onCapture={capture} />
          <label className="qr-label" htmlFor="qr-payload">
            QR payload text
          </label>
          <textarea
            id="qr-payload"
            value={qr}
            onChange={(event) => capture(event.target.value)}
            maxLength={1024}
            rows={4}
            spellCheck={false}
            disabled={blocked}
            placeholder="Paste decoded QR text here"
          />
          <p className="qr-hint">
            Up to 1,024 ASCII characters. QR links are treated as text and never opened. Imports:
            TXT up to 1 KB, PNG/JPEG up to 2 MB. Image decoding requires browser support.
          </p>
          <div className="qr-samples" aria-label="Fictional QR samples">
            {Object.entries(qrSamples).map(([name, text]) => (
              <button type="button" key={name} disabled={blocked} onClick={() => capture(text)}>
                Use {name} sample
              </button>
            ))}
          </div>
          <button
            className="button primary"
            disabled={blocked || !qr}
            onClick={() => void request({ qr })}
          >
            {busy ? 'Loading…' : 'Assess QR'}
            <ArrowRight size={17} />
          </button>
        </section>
        <section className="panel assessment-panel" aria-labelledby="assessment-title">
          <span className="eyebrow">02 · ASSESS</span>
          <h3 id="assessment-title">Merchant assessment</h3>
          {error && (
            <div className="qr-warning" role="alert">
              <p>{error}</p>
              <button
                className="button secondary"
                disabled={blocked}
                onClick={() => void request()}
              >
                Reload saved review
              </button>
            </div>
          )}
          {!review && (
            <div className="qr-empty">
              <ShieldCheck size={30} />
              <p>
                {busy
                  ? 'Restoring your owned review…'
                  : 'Capture or import a QR to see parser facts and merchant eligibility.'}
              </p>
            </div>
          )}
          {review && (
            <>
              <span className={`badge ${review.quotes.length ? 'green' : 'orange'}`}>
                {review.quotes.length ? 'Demo merchant fixture' : 'Review blocked'}
              </span>
              <h4>{review.assessment.merchantDisplayName}</h4>
              <dl className="qr-details">
                <div>
                  <dt>Parser</dt>
                  <dd>
                    {review.assessment.parserStatus} · {review.assessment.parserVersion}
                  </dd>
                </div>
                <div>
                  <dt>Account format</dt>
                  <dd>{review.assessment.accountType}</dd>
                </div>
                <div>
                  <dt>Merchant receives</dt>
                  <dd>
                    {review.assessment.merchantAmount
                      ? formatMoney(toDisplayMoney(review.assessment.merchantAmount))
                      : 'Not validated'}
                  </dd>
                </div>
                <div>
                  <dt>Eligibility evidence</dt>
                  <dd>
                    {review.assessment.eligibility === 'ELIGIBLE'
                      ? 'Fictional registry fixture only'
                      : 'Unavailable'}
                  </dd>
                </div>
                <div>
                  <dt>Private policy (T3)</dt>
                  <dd>Not checked</dd>
                </div>
              </dl>
              <p className="qr-hint">
                {review.reason.replaceAll('_', ' ').toLowerCase()}. A valid checksum verifies
                payload integrity; it does not authenticate a merchant.
              </p>
              <details className="qr-evidence">
                <summary>Assessment evidence</summary>
                <code>{review.assessment.qrDigest}</code>
                <p>
                  Parser facts:{' '}
                  {review.assessment.evidence.filter((e) => e.origin === 'parser').length} · fixture
                  registry records:{' '}
                  {review.assessment.evidence.filter((e) => e.origin === 'simulation').length}. No
                  live provider response.
                </p>
              </details>
            </>
          )}
        </section>
      </div>
      {review && review.quotes.length > 0 && (
        <section className="panel routes-panel" aria-labelledby="routes-title">
          <div className="routes-heading">
            <div>
              <span className="eyebrow">03 · COMPARE & REVIEW</span>
              <h3 id="routes-title">Same merchant. Same THB amount.</h3>
              <p>
                Invented prices from your fixture-USDC wallet. Fees below are already included in
                each total.
              </p>
            </div>
            <span className="badge">
              <Clock3 size={14} />
              {remaining > 0 ? `${remaining}s remaining` : 'Review expired'}
            </span>
          </div>
          {result?.approval ? (
            <div className="approval-result" role="status">
              <Check size={24} />
              <div>
                <h4>Simulation review confirmed</h4>
                <p>
                  Review confirmation itself does not reserve funds. Use the local scenario controls
                  below to run the isolated simulator. Real T3 policy remains unchecked.
                </p>
                <code>{result.approval.id}</code>
              </div>
            </div>
          ) : (
            <>
              <fieldset className="route-options" disabled={blocked || remaining === 0}>
                <legend className="sr-only">Select an illustrative route</legend>
                {review.quotes.map((route, index) => (
                  <label
                    className={`route-option ${selected === route.id ? 'selected' : ''}`}
                    key={route.id}
                  >
                    <div className="route-option-head">
                      <input
                        type="radio"
                        name="route"
                        checked={selected === route.id}
                        onChange={() => {
                          setSelected(route.id);
                          setChecked(false);
                        }}
                      />
                      <strong>Illustrative route {index + 1}</strong>
                      {index === 0 && <span className="badge blue">Lowest total</span>}
                    </div>
                    <div className="route-total">
                      {formatMoney(toDisplayMoney(route.totalSourceDebit))}
                    </div>
                    <p>Total source debit · fixture asset</p>
                    <dl className="qr-details">
                      <div>
                        <dt>Principal</dt>
                        <dd>{formatMoney(toDisplayMoney(route.sourcePrincipal))}</dd>
                      </div>
                      <div>
                        <dt>Included fees</dt>
                        <dd>{formatMoney(toDisplayMoney(route.fees[0].amount))}</dd>
                      </div>
                      <div>
                        <dt>Merchant receives</dt>
                        <dd>{formatMoney(toDisplayMoney(route.merchantAmount))}</dd>
                      </div>
                    </dl>
                  </label>
                ))}
              </fieldset>
              <div className="qr-warning">
                Illustrative quotes cannot execute a real payment. Actual merchant eligibility,
                settlement and private policy are unavailable.
              </div>
              <div className="qr-input-actions">
                <button
                  className="button primary"
                  disabled={blocked || remaining === 0 || !quote}
                  onClick={() => {
                    setChecked(false);
                    setReviewing(true);
                  }}
                >
                  Review selected route
                  <ArrowRight size={17} />
                </button>
                <button
                  className="button secondary"
                  disabled={blocked}
                  onClick={() =>
                    void request({ qr: qrSamples.merchant, replacesReviewRef: review.id })
                  }
                >
                  Refresh prices & review
                </button>
              </div>
            </>
          )}
        </section>
      )}
      {review && (
        <SimulatorPanel
          key={review.id}
          workspace={workspace}
          review={review}
          approved={Boolean(result?.approval)}
          disabled={blocked}
          onBalancesChanged={onBalancesChanged}
        />
      )}
      {reviewing && quote && review && !result?.approval && (
        <Dialog title="Review your simulation" onClose={() => setReviewing(false)}>
          <span className="badge blue">Simulation — no funds moved</span>
          <h3>{review.assessment.merchantDisplayName}</h3>
          <dl className="qr-details">
            <div>
              <dt>Merchant receives</dt>
              <dd>{formatMoney(toDisplayMoney(quote.merchantAmount))}</dd>
            </div>
            <div>
              <dt>Source</dt>
              <dd>
                {workspace.sources.find((s) => s.id === quote.sourceAccountRef)?.name ??
                  quote.sourceAccountRef}{' '}
                · fixture-USDC
              </dd>
            </div>
            <div>
              <dt>Total debit, including fees</dt>
              <dd>{formatMoney(toDisplayMoney(quote.totalSourceDebit))}</dd>
            </div>
            <div>
              <dt>Included fee</dt>
              <dd>{formatMoney(toDisplayMoney(quote.fees[0].amount))}</dd>
            </div>
            <div>
              <dt>Expiry</dt>
              <dd>
                {remaining > 0 ? `${remaining} seconds remaining` : 'Expired — refresh prices'}
              </dd>
            </div>
          </dl>
          <details className="qr-evidence">
            <summary>Bound quote details</summary>
            <code>{quote.routeDigest}</code>
            <p>
              Intent version {review.intent?.version} · {quote.id}
            </p>
            <p>{quote.limitations.join(' · ')}</p>
          </details>
          <div className="modal-callout">
            This confirms your review for the isolated simulator only. Payment execution is
            unavailable. No live T3 check has occurred.
          </div>
          <label className="simulation-check">
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => setChecked(event.target.checked)}
              disabled={blocked || remaining === 0}
            />
            I understand these are fictional prices and I am confirming a simulation review.
          </label>
          {error && (
            <p role="alert" className="qr-warning">
              {error}
            </p>
          )}
          <button
            className="button primary"
            disabled={blocked || remaining === 0 || !checked}
            onClick={() =>
              void request(
                {
                  reviewRef: review.id,
                  intentVersion: review.intent!.version,
                  quoteRef: quote.id,
                  routeDigest: quote.routeDigest,
                  nonce: review.nonce,
                  confirmSimulation: true,
                },
                true,
              )
            }
          >
            {busy ? 'Confirming…' : 'Confirm simulation review'}
            <Check size={17} />
          </button>
        </Dialog>
      )}
    </div>
  );
}
