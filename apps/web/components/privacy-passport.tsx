'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck, RefreshCw, ArrowRight } from 'lucide-react';
import type { Workspace } from '../../../packages/contracts/workspace.ts';
import type { PrivacyState } from '../../../packages/contracts/privacy.ts';
import { privacyClient } from '../lib/privacy-client';
const errors: Record<string, string> = {
  T3_ACCESS_DENIED:
    'The agent could not access this policy. No private eligibility decision was returned. Review the grant and request a new check after access is restored.',
  T3_CREDITS_UNAVAILABLE:
    'Testnet credits are unavailable. No private eligibility decision was returned.',
  T3_TRANSPORT_UNVERIFIED:
    'The testnet connection could not be verified. Private checks are unavailable until the provider connection is verified.',
  T3_RATE_LIMIT:
    'The provider’s query interval was reached. Wait a minute before explicitly requesting a new check.',
  T3_NOT_CONFIGURED: 'The private-check provider is not configured.',
  T3_INTERRUPTED:
    'The request was interrupted. Refresh saved status before explicitly starting another.',
  T3_CANCELLED: 'The request was cancelled. No accepted verdict is available.',
  T3_UNAVAILABLE: 'The provider is unavailable. No eligibility decision was returned.',
};
export function PrivacyPassport({
  workspace,
  unavailable,
}: {
  workspace: Workspace;
  unavailable: boolean;
}) {
  const [state, setState] = useState<PrivacyState | null>(null),
    [busy, setBusy] = useState(false),
    [ack, setAck] = useState(false),
    [problem, setProblem] = useState<string | null>(null),
    [now, setNow] = useState(() => Date.now());
  const active = useRef<AbortController | null>(null),
    sequence = useRef(0);
  const latest = state?.latest,
    expired = Boolean(latest?.expiresAt && Date.parse(latest.expiresAt) <= now),
    wait = state?.nextAvailableAt
      ? Math.max(0, Math.ceil((Date.parse(state.nextAvailableAt) - now) / 1000))
      : 0;
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    active.current?.abort();
    const abort = new AbortController();
    active.current = abort;
    try {
      const result = await privacyClient.load(workspace, abort.signal);
      if (id === sequence.current && !abort.signal.aborted) {
        setState(result);
        setProblem(null);
      }
    } catch (e) {
      if (id === sequence.current && !abort.signal.aborted)
        setProblem(e instanceof Error ? e.message : 'Status unavailable');
    }
  }, [workspace]);
  useEffect(() => {
    const id = ++sequence.current;
    const abort = new AbortController();
    active.current?.abort();
    active.current = abort;
    privacyClient
      .load(workspace, abort.signal)
      .then((result) => {
        if (id === sequence.current && !abort.signal.aborted) {
          setState(result);
          setProblem(null);
        }
      })
      .catch((e) => {
        if (id === sequence.current && !abort.signal.aborted)
          setProblem(e instanceof Error ? e.message : 'Status unavailable');
      });
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      active.current?.abort();
      clearInterval(timer);
    };
  }, [workspace]);
  useEffect(() => {
    if (unavailable) {
      sequence.current++;
      active.current?.abort();
    }
  }, [unavailable]);
  async function run() {
    if (busy || unavailable || !ack) return;
    const id = ++sequence.current;
    active.current?.abort();
    const abort = new AbortController();
    active.current = abort;
    setBusy(true);
    setProblem(null);
    try {
      const result = await privacyClient.check(
        workspace,
        abort.signal,
        `private_${crypto.randomUUID()}`,
      );
      if (id !== sequence.current || abort.signal.aborted) return;
      setState((current) =>
        current
          ? {
              ...current,
              latest: result,
              nextAvailableAt: new Date(Date.now() + 61000).toISOString(),
            }
          : current,
      );
      const saved = await privacyClient.load(workspace, abort.signal);
      if (id === sequence.current && !abort.signal.aborted) setState(saved);
    } catch (e) {
      if (id === sequence.current && !abort.signal.aborted)
        setProblem(e instanceof Error ? e.message : 'Check unavailable');
    } finally {
      setBusy(false);
    }
  }
  const configured = state?.provider === 'configured' || state?.provider === 'test_double';
  return (
    <div className="feature-grid">
      <section className="content-card">
        <div className="big-feature-icon">
          <ShieldCheck size={30} />
        </div>
        <span className="badge blue">PRIVACY PASSPORT · TESTNET</span>
        <h2>Check facts. Keep the record private.</h2>
        <p>
          A narrowly delegated agent can check four fixed readiness predicates about the operator’s
          synthetic test profile. No private record is sent to your browser or the travel assistant.
        </p>
        <div className="modal-callout">
          This is self-attested demo data. It does not verify your identity, merchant eligibility or
          permission to spend. Results belong to this browser session and expire after one minute.
        </div>
        <label className="simulation-check">
          <input
            type="checkbox"
            checked={ack}
            onChange={(e) => setAck(e.target.checked)}
            disabled={busy || unavailable}
          />
          I understand this check uses the shared synthetic testnet profile for this demo session.
        </label>
        <div className="privacy-actions">
          <button
            className="button primary"
            onClick={() => void run()}
            disabled={
              !configured || !ack || busy || unavailable || wait > 0 || latest?.status === 'RUNNING'
            }
          >
            {busy
              ? 'Checking…'
              : wait > 0
                ? `Available in ${wait}s`
                : 'Run private readiness check'}
            <ArrowRight size={16} />
          </button>
          <button
            className="button secondary"
            onClick={() => void refresh()}
            disabled={busy || unavailable}
          >
            <RefreshCw size={16} />
            Refresh saved status
          </button>
        </div>
        {!configured && (
          <p className="qr-hint">
            Private checks are unavailable until backend testnet setup is complete.
          </p>
        )}
        {unavailable && (
          <p className="qr-warning" role="status">
            Reconnect the workspace before requesting a check.
          </p>
        )}
        {problem && (
          <p className="qr-warning" role="status">
            {problem}
          </p>
        )}
        <p className="qr-hint">
          Only Run makes a provider call. Refresh, navigation and reconnect read saved results. This
          shared demo is limited to 5 starts per session and 12 per day overall.
        </p>
      </section>
      <section className="content-card" aria-live="polite">
        <h2>Saved private-check result</h2>
        {!latest ? (
          <p>No check is saved for this session. Identity and eligibility remain unknown.</p>
        ) : (
          <>
            <span className="badge">{expired ? 'EXPIRED' : latest.status}</span>
            <p>
              {expired
                ? 'This evidence is stale. Explicitly request a new check before using it.'
                : latest.status === 'ALLOW'
                  ? 'The fixed synthetic readiness predicates passed.'
                  : latest.status === 'DENY'
                    ? 'One or more synthetic readiness predicates did not pass.'
                    : latest.status === 'RUNNING'
                      ? 'A check is in progress. Read saved status rather than starting another.'
                      : (errors[latest.errorCode ?? ''] ??
                        'No current private decision is available.')}
            </p>
            {latest.predicates && (
              <ul className="entry-features">
                {Object.entries(latest.predicates).map(([key, value]) => (
                  <li key={key}>
                    <ShieldCheck size={16} />
                    {
                      (
                        {
                          adult: 'Adult predicate',
                          kycCurrent: 'Synthetic KYC predicate',
                          documentCurrent: 'Document-current predicate',
                          residencySupported: 'Supported-residency predicate',
                        } as Record<string, string>
                      )[key]
                    }
                    : {value ? 'Passed' : 'Not passed'}
                  </li>
                ))}
              </ul>
            )}
            {latest.checkedAt && (
              <p className="muted">
                Observed {new Date(latest.checkedAt).toLocaleTimeString()}. Expires{' '}
                {new Date(latest.expiresAt!).toLocaleTimeString()}.
              </p>
            )}
            {latest.origin !== 'none' && (
              <p className="qr-hint">
                {latest.origin === 't3_live'
                  ? 'Actual T3 testnet response · synthetic profile'
                  : 'Injected test double · not live T3'}
              </p>
            )}
          </>
        )}
        <h3>Permission boundaries</h3>
        <p>
          The agent can call the fixed check only. It cannot store or delete the owner’s record,
          change grants, or execute payments. Revocation blocks new dependent checks; a saved result
          remains a dated observation.
        </p>
      </section>
    </div>
  );
}
