'use client';
import { AlertCircle, LoaderCircle, RefreshCw, WifiOff } from 'lucide-react';
import type { WorkspaceState } from '../lib/demo-client.ts';

export function DataStatus({ state, onRefresh }: { state: WorkspaceState; onRefresh: () => void }) {
  const workspace = state.workspace;
  if (!workspace) return null;
  const date = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Kuala_Lumpur',
  }).format(new Date(workspace.readAt));
  return (
    <div id="workspace-data-status" className={`data-status ${state.problem ? 'has-problem' : ''}`}>
      <div aria-live="polite">
        {state.problem ? (
          <>
            <span className="data-status-heading">
              {state.offline ? <WifiOff size={17} /> : <AlertCircle size={17} />}Showing the last
              loaded information
            </span>
            <p>{state.problem.message}</p>
          </>
        ) : (
          <>
            <span className="data-status-heading">
              {state.refreshing ? (
                <LoaderCircle size={15} className="spin" />
              ) : (
                <span className="status-dot" />
              )}
              {state.refreshing ? 'Updating your workspace…' : `Last refreshed ${date} MYT`}
            </span>
            {state.notice && <p>{state.notice}</p>}
          </>
        )}
      </div>
      <button
        className="text-button"
        onClick={onRefresh}
        disabled={state.refreshing || state.signingOut}
        aria-label="Refresh workspace"
      >
        <RefreshCw size={15} className={state.refreshing ? 'spin' : ''} />
        {state.refreshing ? 'Refreshing' : 'Refresh'}
      </button>
    </div>
  );
}
