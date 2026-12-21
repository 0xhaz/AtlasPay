'use client';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Compass, RefreshCw, ShieldCheck, Sparkles, X } from 'lucide-react';
import {
  preferenceRequests,
  type AssistantState,
  type AssistantRun,
} from '../../../packages/contracts/assistant.ts';
import type { Workspace } from '../../../packages/contracts/workspace.ts';
import { assistantClient } from '../lib/assistant-client.ts';
import { Dialog } from './dialog';
const errors: Record<string, string> = {
  MODEL_NOT_CONFIGURED: 'The API key is not configured. No model was called.',
  MODEL_UNAVAILABLE: 'The provider was unavailable. No model report was accepted.',
  MODEL_TIMEOUT: 'The 45-second model deadline was reached. No report was accepted.',
  MODEL_INCOMPLETE: 'The provider returned an incomplete response. No report was accepted.',
  MODEL_REFUSED: 'The model declined this request.',
  TOOL_REJECTED: 'The model requested an unsupported tool or context. The request was blocked.',
  INVALID_REPORT: 'The model returned an ungrounded or incomplete report. It was rejected.',
  EVIDENCE_CHANGED:
    'The underlying demo data changed or expired during the run. Refresh and explicitly start again.',
  RUN_INTERRUPTED: 'The server run was interrupted. Refresh before explicitly retrying.',
  AGENT_CANCELLED: 'The request was cancelled. No new tools will be started.',
  TOOL_BUDGET: 'The tool-call limit was reached. No report was accepted.',
  MODEL_ROUND_LIMIT: 'The model-round limit was reached. No report was accepted.',
};
const workflows = [
  {
    id: 'readiness' as const,
    title: 'Prepare my trip',
    description: 'Prioritize trip and wallet findings.',
    icon: Compass,
  },
  {
    id: 'payment-assistance' as const,
    title: 'Help me pay',
    description: 'Explain the latest QR assessment and prices.',
    icon: Sparkles,
  },
  {
    id: 'recovery-assistance' as const,
    title: 'Help with this payment',
    description: 'Explain the original status and recovery evidence.',
    icon: ShieldCheck,
  },
];
export function TravelAssistant({
  workspace,
  disabled,
  onNavigate,
  onPreferencesApplied,
}: {
  workspace: Workspace;
  disabled: boolean;
  onNavigate: (view: 'trip' | 'scan' | 'activity') => void;
  onPreferencesApplied: () => void;
}) {
  const [state, setState] = useState<AssistantState | null>(null),
    [run, setRun] = useState<AssistantRun | null>(null),
    [workflow, setWorkflow] = useState<AssistantRun['workflow']>('readiness'),
    [preference, setPreference] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [reviewPreference, setReviewPreference] = useState(false),
    [confirmed, setConfirmed] = useState(false);
  const active = useRef<AbortController | null>(null),
    reading = useRef<AbortController | null>(null),
    intent = useRef<{ signature: string; key: string } | null>(null),
    epoch = useRef({ value: 0 });
  async function refresh() {
    reading.current?.abort();
    const abort = new AbortController();
    reading.current = abort;
    try {
      const value = await assistantClient.load(workspace, abort.signal);
      if (abort.signal.aborted) return;
      setState(value);
      setError('');
      setLoading(false);
      if (value.runs[0]) setRun(value.runs[0]);
    } catch (failure) {
      if (!abort.signal.aborted) {
        setError(failure instanceof Error ? failure.message : 'State unavailable.');
        setLoading(false);
      }
    }
  }
  useEffect(() => {
    const lifecycle = epoch.current;
    const abort = new AbortController();
    reading.current = abort;
    assistantClient
      .load(workspace, abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) {
          setState(value);
          setLoading(false);
          if (value.runs[0]) setRun(value.runs[0]);
        }
      })
      .catch((failure) => {
        if (!abort.signal.aborted) {
          setError(failure instanceof Error ? failure.message : 'State unavailable.');
          setLoading(false);
        }
      });
    return () => {
      lifecycle.value++;
      active.current?.abort();
      reading.current?.abort();
    };
    // Owner/generation/CSRF remounts this component; a balance refresh preserves its report.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (run?.status !== 'RUNNING' || disabled || busy) return;
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run?.status, disabled, busy]);
  const missing =
    workflow === 'payment-assistance'
      ? !state?.contexts.reviewRef
      : workflow === 'recovery-assistance'
        ? !state?.contexts.paymentRef
        : false;
  const unavailable = disabled || busy || loading;
  async function start() {
    if (unavailable || !state || missing) return;
    const body = {
      workflow,
      reviewRef: workflow === 'payment-assistance' ? state.contexts.reviewRef : null,
      paymentRef: workflow === 'recovery-assistance' ? state.contexts.paymentRef : null,
      preferenceText: preference || null,
    };
    const signature = JSON.stringify(body);
    if (intent.current?.signature !== signature)
      intent.current = { signature, key: crypto.randomUUID() };
    active.current?.abort();
    const abort = new AbortController();
    active.current = abort;
    const token = epoch.current.value;
    setBusy(true);
    setError('');
    setReviewPreference(false);
    setConfirmed(false);
    try {
      const value = await assistantClient.run(workspace, abort.signal, {
        ...body,
        key: intent.current.key,
      });
      if (abort.signal.aborted || token !== epoch.current.value) return;
      setRun(value);
      intent.current = null;
      void refresh();
    } catch (failure) {
      if (!abort.signal.aborted && token === epoch.current.value)
        setError(failure instanceof Error ? failure.message : 'Run unavailable.');
    } finally {
      if (!abort.signal.aborted && token === epoch.current.value) setBusy(false);
    }
  }
  async function apply() {
    if (!run?.proposal || !confirmed || unavailable) return;
    const proposal = run.proposal,
      abort = new AbortController();
    active.current = abort;
    setBusy(true);
    setError('');
    try {
      await assistantClient.apply(workspace, abort.signal, {
        key: `apply:${proposal.id}`,
        proposalRef: proposal.id,
        expectedVersion: proposal.baseVersion,
        confirm: true,
      });
      if (abort.signal.aborted) return;
      setReviewPreference(false);
      setConfirmed(false);
      onPreferencesApplied();
      await refresh();
    } catch (failure) {
      if (!abort.signal.aborted)
        setError(failure instanceof Error ? failure.message : 'Preferences could not be applied.');
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  const stale = Boolean(run && state && Date.parse(run.expiresAt) <= Date.parse(state.serverTime));
  return (
    <div className="assistant-flow">
      <section className="assistant-intro">
        <span className="eyebrow">
          <Sparkles size={16} /> TRAVEL SPEND ASSISTANT
        </span>
        <h2>A useful next step, grounded in your demo.</h2>
        <p>
          Choose a workflow. The model prioritizes service findings; amounts, statuses and next
          actions come from validated local records.
        </p>
        <span className="badge blue">Simulation — no funds moved</span>
      </section>
      <section className="panel assistant-controls">
        <div className="routes-heading">
          <div>
            <h3>What would help?</h3>
            <p className="qr-hint">
              {state?.provider.status === 'configured'
                ? `Anthropic configured · ${state.provider.modelId}. A successful response receipt is required for live verification.`
                : state?.provider.status === 'test_double'
                  ? 'Injected model test double · does not count as live AI.'
                  : 'Anthropic is not configured. Set the backend-only local key to enable a model call.'}
            </p>
          </div>
          <button
            className="button secondary"
            disabled={disabled || busy}
            onClick={() => void refresh()}
          >
            <RefreshCw size={16} /> Refresh context
          </button>
        </div>
        <fieldset className="assistant-workflows" disabled={unavailable}>
          <legend className="sr-only">Assistant workflow</legend>
          {workflows.map(({ id, title, description, icon: Icon }) => (
            <label key={id} className={`assistant-workflow ${workflow === id ? 'selected' : ''}`}>
              <input
                type="radio"
                name="assistant-workflow"
                checked={workflow === id}
                onChange={() => setWorkflow(id)}
              />
              <Icon size={21} />
              <strong>{title}</strong>
              <span>{description}</span>
            </label>
          ))}
        </fieldset>
        {missing && (
          <p className="qr-warning">
            {workflow === 'payment-assistance'
              ? 'Assess a QR in Scan & pay first. This workflow uses your latest owned review.'
              : 'Start a local payment scenario first. This workflow uses your latest owned simulation.'}
          </p>
        )}
        <label className="qr-label" htmlFor="preference-request">
          Optional preference request
        </label>
        <select
          id="preference-request"
          value={preference}
          onChange={(event) => setPreference(event.target.value)}
          disabled={unavailable}
        >
          <option value="">Keep current preferences</option>
          {Object.values(preferenceRequests).map((text) => (
            <option key={text} value={text}>
              {text}
            </option>
          ))}
        </select>
        <p className="qr-hint">
          These supported sentences prepare a versioned before/after proposal. No free-text
          documents, keys or real identity data are sent. Preferences guide explanations; they never
          create disclosure or spending authority.
        </p>
        {state && (
          <p className="qr-hint">
            Current guidance:{' '}
            {state.preferences.values.routePriority.toLowerCase().replaceAll('_', ' ')} ·{' '}
            {state.preferences.values.explanationStyle.toLowerCase()} · version{' '}
            {state.preferences.version}. Workflow runs capped at {state.provider.sessionDailyLimit}
            /session/day and {state.provider.globalDailyLimit} total/day; four rounds, eight tools,
            45 seconds.
          </p>
        )}
        {error && (
          <div className="qr-warning" role="alert">
            {error} Existing findings may be out of date.
          </div>
        )}
        <div className="qr-input-actions">
          <button
            className="button primary"
            disabled={
              unavailable ||
              missing ||
              state?.provider.status === 'not_configured' ||
              run?.status === 'RUNNING'
            }
            onClick={() => void start()}
          >
            {busy ? 'Working…' : 'Run assistant workflow'}
            <ArrowRight size={17} />
          </button>
          {busy && (
            <button
              className="button secondary"
              onClick={() => {
                active.current?.abort();
                setBusy(false);
                setError('Request cancelled. Refresh saved status before retrying.');
              }}
            >
              <X size={16} /> Cancel
            </button>
          )}
        </div>
        <p className="qr-hint">
          Only this explicit action makes model calls. Refresh, navigation and reconnect only read
          saved state. The model cannot execute payments, apply preferences, change grants or reset
          data.
        </p>
      </section>
      {run && (
        <section className="panel assistant-report" aria-label="Saved assistant result">
          <div className="routes-heading">
            <div>
              <span className="eyebrow">SAVED RESULT</span>
              <h3>{workflows.find((item) => item.id === run.workflow)?.title}</h3>
            </div>
            <span className="badge">
              {run.status === 'SUCCEEDED'
                ? run.origin === 'anthropic_live'
                  ? 'Claude response verified'
                  : run.origin === 'openai_live'
                    ? 'Historical OpenAI response verified'
                    : 'Test-double report'
                : run.status.replaceAll('_', ' ')}
            </span>
          </div>
          {stale && (
            <p className="qr-warning">
              This report's evidence window has expired. Refresh context and explicitly run again
              before relying on its findings.
            </p>
          )}
          {run.errorCode && (
            <p className="qr-warning" role="status">
              {errors[run.errorCode] ?? 'The run did not produce a validated report.'} Deterministic
              continuity findings remain below.
            </p>
          )}
          {run.report ? (
            <>
              <div className="assistant-findings">
                {run.report.findings.map((fact) => (
                  <article key={fact.code}>
                    <span className={`badge ${fact.status === 'READY' ? 'green' : ''}`}>
                      {fact.status.replaceAll('_', ' ')}
                    </span>
                    <p>{fact.explanation}</p>
                    <span className="qr-hint">
                      Service evidence · {fact.evidenceRefs.join(', ')}
                    </span>
                  </article>
                ))}
              </div>
              <div className="qr-input-actions">
                {run.report.proposedActions
                  .filter((action) => action.type !== 'REVIEW_PREFERENCES')
                  .map((action) => (
                    <button
                      className="button secondary"
                      key={`${action.type}:${action.reference}`}
                      onClick={() =>
                        onNavigate(
                          action.type === 'OPEN_TRIP'
                            ? 'trip'
                            : action.type === 'REVIEW_ROUTE'
                              ? 'scan'
                              : 'activity',
                        )
                      }
                    >
                      {action.type === 'OPEN_TRIP'
                        ? 'Open trip'
                        : action.type === 'REVIEW_ROUTE'
                          ? 'Open Scan & pay'
                          : 'Open original activity'}
                      <ArrowRight size={16} />
                    </button>
                  ))}
              </div>
            </>
          ) : run.status === 'RUNNING' ? (
            <p>Model run in progress. Saved status will be read again; no second run is started.</p>
          ) : null}
          {run.proposal && (
            <div className="preference-summary">
              <h4>Guidance preference proposal</h4>
              <p>
                {run.proposal.state === 'APPLIED'
                  ? 'This owner-reviewed proposal has been applied.'
                  : 'Prepared for your review. Current preferences have not changed.'}
              </p>
              <button
                className="button secondary"
                disabled={unavailable || run.proposal.state === 'APPLIED'}
                onClick={() => {
                  setConfirmed(false);
                  setReviewPreference(true);
                }}
              >
                Review before & after
                <ArrowRight size={16} />
              </button>
            </div>
          )}
          <details
            className="qr-evidence"
            open={state?.preferences.values.explanationStyle === 'DETAILED'}
          >
            <summary>Model and evidence receipt</summary>
            <p>
              {run.origin} · {run.modelId ?? 'No model call'} · {run.promptVersion}
            </p>
            {run.receipt.responseIds.length ? (
              <p>
                {run.receipt.rounds} receipted rounds / {run.receipt.toolCalls} tools. Input tokens{' '}
                {run.receipt.inputTokens}; output tokens {run.receipt.outputTokens}.
              </p>
            ) : (
              <p>
                No completed provider response receipt is recorded. Usage is unavailable for an
                interrupted or failed request.
              </p>
            )}
            {run.receipt.responseIds.map((id) => (
              <code key={id}>
                {id}
                <br />
              </code>
            ))}
            <p>
              No raw model reasoning, private T3 profile, QR payload or credentials are stored in
              this receipt. Model interaction is not payment or identity evidence.
            </p>
          </details>
        </section>
      )}
      <section className="panel assistant-continuity">
        <span className="eyebrow">DETERMINISTIC CONTINUITY</span>
        <h3>Available without a model verdict.</h3>
        <p className="qr-hint">
          These findings come directly from local services, separately from any AI report.
        </p>
        <div className="assistant-findings">
          {state?.continuity.map((fact) => (
            <article key={fact.id}>
              <strong>{fact.id.replaceAll('_', ' ').toLowerCase()}</strong>
              <p>{fact.explanation}</p>
            </article>
          )) ?? (
            <p>{loading ? 'Reading owned context…' : 'Refresh to load continuity findings.'}</p>
          )}
        </div>
      </section>
      {reviewPreference && run?.proposal && (
        <Dialog title="Review guidance preferences" onClose={() => setReviewPreference(false)}>
          <span className="badge">Guidance only · no financial or disclosure authority</span>
          <table className="preference-comparison">
            <thead>
              <tr>
                <th>Setting</th>
                <th>Before</th>
                <th>After</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Route guidance</th>
                <td>{run.proposal.before.routePriority}</td>
                <td>{run.proposal.after.routePriority}</td>
              </tr>
              <tr>
                <th>Explanation style</th>
                <td>{run.proposal.before.explanationStyle}</td>
                <td>{run.proposal.after.explanationStyle}</td>
              </tr>
            </tbody>
          </table>
          <p className="qr-hint">
            Base version {run.proposal.baseVersion}. Privacy capability remains unverified; this
            does not change grants, quote order, balances or payment authority.
          </p>
          <label className="simulation-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              disabled={unavailable}
            />
            Apply only these displayed guidance preferences.
          </label>
          {error && (
            <p className="qr-warning" role="alert">
              {error}
            </p>
          )}
          <button
            className="button primary"
            disabled={unavailable || !confirmed || run.proposal.state === 'APPLIED'}
            onClick={() => void apply()}
          >
            Apply reviewed preferences
            <Check size={17} />
          </button>
        </Dialog>
      )}
    </div>
  );
}
