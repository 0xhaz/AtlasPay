'use client';
import { useState } from 'react';
import { ArrowLeftRight, ArrowUpRight, CreditCard, Landmark, Wallet } from 'lucide-react';
import type { Workspace } from '../../../packages/contracts/workspace.ts';
import { formatMoney } from '../../../packages/domain/money.ts';
import { toDisplayMoney, unitsOf } from '../../../packages/domain/quantities.ts';
import { Dialog } from './dialog';

export function FundingSources({
  workspace,
  stale = false,
}: {
  workspace: Workspace;
  stale?: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const source = workspace.sources.find((source) => source.id === selected);
  const balance = workspace.balances.find((balance) => balance.accountRef === selected);
  if (!workspace.sources.length)
    return (
      <section className="content-card empty-state">
        <Wallet size={32} />
        <h2>No funding sources recorded</h2>
        <p>
          This demo currently has no sources. Refresh the workspace after restoring its seed. No
          bank or wallet connection will be created automatically.
        </p>
      </section>
    );
  return (
    <>
      <div className="funding-intro">
        <p>
          Review each source in its own currency. Reserved, pending and recovery amounts are shown
          separately.
        </p>
        <span className="badge blue">{workspace.sources.length} synthetic sources</span>
      </div>
      <div className="funding-grid">
        {workspace.sources.map((source) => {
          const item = workspace.balances.find((balance) => balance.accountRef === source.id)!;
          const Icon =
            source.type === 'bank'
              ? Landmark
              : source.type === 'card'
                ? CreditCard
                : source.type === 'conversion'
                  ? ArrowLeftRight
                  : Wallet;
          return (
            <article key={source.id} className="funding-card">
              <div className="funding-card-heading">
                <span className={`metric-icon ${source.type === 'conversion' ? 'teal' : 'blue'}`}>
                  <Icon size={22} />
                </span>
                <span className="badge">Simulation</span>
              </div>
              <h2>{source.name}</h2>
              <p>{source.maskedRef}</p>
              <span className="funding-balance-label">Confirmed fixture balance</span>
              <strong className="funding-total">
                {formatMoney(toDisplayMoney(item.confirmed))}
              </strong>
              <dl className="funding-categories">
                <div>
                  <dt>Available</dt>
                  <dd>{formatMoney(toDisplayMoney(item.available))}</dd>
                </div>
                <div>
                  <dt>Reserved</dt>
                  <dd>{formatMoney(toDisplayMoney(item.reserved))}</dd>
                </div>
                <div>
                  <dt>Pending</dt>
                  <dd>{formatMoney(toDisplayMoney(item.pending))}</dd>
                </div>
                <div>
                  <dt>Under recovery</dt>
                  <dd>{formatMoney(toDisplayMoney(item.underRecovery))}</dd>
                </div>
              </dl>
              <div className="funding-card-footer">
                <span>
                  {source.type === 'conversion'
                    ? 'Simulator destination'
                    : source.type === 'card'
                      ? 'No issuer connection'
                      : 'No live account connected'}
                </span>
                <button
                  className="text-button"
                  onClick={() => setSelected(source.id)}
                  aria-label={`View ${source.name} details`}
                >
                  View details <ArrowUpRight size={17} />
                </button>
              </div>
            </article>
          );
        })}
      </div>
      <div className="modal-callout">
        No deposits or transfers are available. A funding-source fixture is a display record and
        grants no debit authority. Pending funds are excluded from the confirmed balance.
      </div>
      {source && balance && (
        <Dialog title={source.name} onClose={() => setSelected(null)}>
          <span className="badge blue">Synthetic source</span>
          <p>
            Last refreshed{' '}
            {new Intl.DateTimeFormat('en-GB', {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
              timeZone: 'Asia/Kuala_Lumpur',
            }).format(new Date(workspace.readAt))}{' '}
            MYT
          </p>
          {stale && (
            <div className="modal-callout">
              These are the last loaded fixture values. Refresh the workspace before relying on its
              current state.
            </div>
          )}
          <p className="detail-amount">{formatMoney(toDisplayMoney(balance.available))}</p>
          <p>Available in simulation</p>
          <dl className="detail-list">
            <div>
              <dt>Asset</dt>
              <dd>
                {source.assetId === 'fixture:usdc'
                  ? 'USDC-like fixture · 6 decimals'
                  : source.assetId.slice(5)}
              </dd>
            </div>
            <div>
              <dt>Confirmed</dt>
              <dd>{formatMoney(toDisplayMoney(balance.confirmed))}</dd>
            </div>
            <div>
              <dt>Reserved</dt>
              <dd>{formatMoney(toDisplayMoney(balance.reserved))}</dd>
            </div>
            <div>
              <dt>Pending</dt>
              <dd>{formatMoney(toDisplayMoney(balance.pending))}</dd>
            </div>
            <div>
              <dt>Under recovery</dt>
              <dd>{formatMoney(toDisplayMoney(balance.underRecovery))}</dd>
            </div>
          </dl>
          <div className="modal-callout">
            {unitsOf(balance.pending) > 0n ? 'The pending amount is not available to spend. ' : ''}
            {source.type === 'card'
              ? 'No card has been issued or linked. This is a masked fixture record.'
              : source.type === 'conversion'
                ? 'This destination is used only by the AtlasPay simulator. No merchant settlement has occurred.'
                : 'No provider account or external wallet is connected.'}
          </div>
        </Dialog>
      )}
    </>
  );
}
