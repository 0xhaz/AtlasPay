'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Check,
  CircleHelp,
  Compass,
  Globe2,
  Landmark,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Menu,
  Plane,
  Plus,
  ScanLine,
  Search,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Dashboard } from '../../../packages/contracts/index.ts';
import { formatMoney } from '../../../packages/domain/money.ts';
import { findSourceBalance, projectDashboard } from '../../../packages/domain/workspace-view.ts';
import { toDisplayMoney } from '../../../packages/domain/quantities.ts';
import { useWorkspace, useWorkspaceView, type View } from '../lib/use-workspace.ts';
import { Dialog as Modal } from './dialog';
import { FundingSources } from './funding-sources';
import { TripReadiness, TripSummary } from './trip-readiness';
import { DataStatus } from './data-status';
import { TravelAssistant } from './travel-assistant';
import { SimulationActivity } from './simulation-status';
import { ScanPay } from './scan-pay';

const navigation: { id: View; label: string; icon: LucideIcon }[] = [
  { id: 'wallet', label: 'Overview', icon: LayoutDashboard },
  { id: 'funding', label: 'Funding sources', icon: Wallet },
  { id: 'trip', label: 'My trip', icon: Plane },
  { id: 'scan', label: 'Scan & pay', icon: ScanLine },
  { id: 'activity', label: 'Activity', icon: ArrowUpRight },
  { id: 'permissions', label: 'Privacy Passport', icon: ShieldCheck },
  { id: 'agent', label: 'Travel assistant', icon: Sparkles },
];

function Brand() {
  return (
    <span className="brand">
      <span className="brand-symbol">
        <Compass size={24} strokeWidth={2.2} />
      </span>
      <span>
        atlas<span className="brand-pay">pay</span>
        <span className="brand-period">.</span>
      </span>
    </span>
  );
}
function Badge({ children, tone = '' }: { children: ReactNode; tone?: string }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function AtlasApp() {
  const { state: clientState, refresh: reload, enter, signOut: leave } = useWorkspace();
  const workspace = clientState.workspace;
  const data = workspace ? projectDashboard(workspace) : null;
  const state = clientState.phase,
    error = clientState.problem?.message ?? '';
  const [view, setView] = useWorkspaceView();
  const [mobileNav, setMobileNav] = useState(false);
  const asideRef = useRef<HTMLElement>(null);
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState('all');
  const [modal, setModalState] = useState<{
    title: string;
    content: ReactNode;
    scopeKey: string;
  } | null>(null);
  const generationKey = workspace ? `${workspace.sessionId}:${workspace.generation}` : '';
  const scopeKey = workspace ? `${generationKey}:${workspace.readAt}` : '';
  const setModal = (value: { title: string; content: ReactNode } | null) =>
    setModalState(value ? { ...value, scopeKey } : null);
  useEffect(() => {
    if (state === 'ready') document.getElementById('main-content')?.focus({ preventScroll: true });
  }, [view, state]);
  useEffect(() => {
    if (!mobileNav) return;
    const previous = document.activeElement as HTMLElement | null;
    const drawer = asideRef.current;
    (drawer?.querySelector('[aria-current="page"]') as HTMLElement | null)?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileNav(false);
        return;
      }
      if (event.key !== 'Tab' || !drawer) return;
      const items = [...drawer.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')].filter(
        (item) => item.getClientRects().length,
      );
      const first = items[0],
        last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    const onResize = () => {
      if (window.innerWidth > 800) setMobileNav(false);
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      previous?.focus();
    };
  }, [mobileNav]);
  function navigate(next: View) {
    setView(next);
    setMobileNav(false);
    setSearch('');
    setFilter('all');
  }
  async function refresh() {
    setModal(null);
    await reload();
  }
  async function enterDemo() {
    setModal(null);
    await enter();
  }
  async function signOut() {
    setModal(null);
    if (await leave()) navigate('wallet');
  }

  if (state !== 'ready' || !data || !workspace)
    return (
      <main className="entry-page">
        <div className="entry-brand">
          <Brand />
          <Badge>LOCAL DEMO</Badge>
        </div>
        <div className="entry-grid">
          <section className="entry-copy">
            <span className="eyebrow">
              <span className="status-dot" /> BUILT FOR THE WAY YOU TRAVEL
            </span>
            <h1>
              Your money.
              <br />
              Ready for
              <br />
              <span>the journey.</span>
            </h1>
            <p>
              A little less payment uncertainty.
              <br />A little more room to explore.
            </p>
            <div className="entry-route">
              <span>KUALA LUMPUR</span>
              <span className="route-line">
                <Plane size={18} />
              </span>
              <span>BANGKOK</span>
            </div>
            <div className="entry-note">
              <ShieldCheck size={18} />
              <span>Synthetic funds. Clear permissions. You stay in control.</span>
            </div>
          </section>
          <section className="entry-card">
            <div className="entry-card-icon">
              <Wallet size={28} />
            </div>
            <Badge tone="blue">YOUR LOCAL WORKSPACE</Badge>
            <h2>
              {state === 'expired'
                ? 'Your demo session ended.'
                : state === 'error'
                  ? 'Let’s reconnect.'
                  : 'Meet your travel wallet.'}
            </h2>
            <p>Explore AtlasPay with Amina, a fictional traveler planning a week in Thailand.</p>
            <div className="persona-preview">
              <span className="avatar">AD</span>
              <div>
                <strong>Amina Demo</strong>
                <span>Malaysia → Thailand · 7 days</span>
              </div>
              <Badge>Fictional</Badge>
            </div>
            <ul className="entry-features">
              <li>
                <Check size={17} />
                Seeded wallet and funding sources
              </li>
              <li>
                <Check size={17} />A trip overview and sample activity
              </li>
              <li>
                <Check size={17} />
                Your session saved on this computer
              </li>
            </ul>
            {error && (
              <div className="error-box" role="alert">
                {error}
              </div>
            )}
            <button
              className="button primary entry-button"
              disabled={state === 'loading'}
              onClick={() =>
                void (state === 'error' || clientState.offline ? refresh() : enterDemo())
              }
            >
              {state === 'loading' ? (
                <>
                  <LoaderCircle className="spin" size={18} /> Loading local workspace
                </>
              ) : (
                <>
                  {state === 'error' || clientState.offline
                    ? 'Retry connection'
                    : state === 'expired'
                      ? 'Enter a new demo'
                      : 'Enter the demo'}{' '}
                  <ArrowRight size={18} />
                </>
              )}
            </button>
            <div className="entry-disclaimer">
              Simulation — no funds moved.
              <br />
              AI provider status is shown in Travel assistant. Private T3 checks remain unavailable.
            </div>
          </section>
        </div>
        <footer className="entry-footer">
          <span>ATLASPAY / LOCAL DEVELOPMENT</span>
          <span>One wallet. More possibilities.</span>
        </footer>
      </main>
    );

  const selected = navigation.find((item) => item.id === view)!;
  const walletBalance = findSourceBalance(workspace, 'wallet', 'fixture:usdc');
  const bankBalance = findSourceBalance(workspace, 'bank', 'fiat:MYR');
  const filteredActivity = data.activity.filter(
    (item) =>
      (filter === 'all' || item.status === filter) &&
      `${item.merchant} ${item.category} ${item.description}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const sourceInfo = () => navigate('funding');

  function openActivity(item: Dashboard['activity'][number]) {
    setModal({
      title: item.merchant,
      content: (
        <>
          <Badge tone={item.status === 'recovery' ? 'amber' : ''}>
            {item.status === 'recovery' ? 'Recovery fixture' : `${item.status} fixture`}
          </Badge>
          <p className="detail-amount">
            {item.direction === 'out' ? '−' : '+'}
            {formatMoney(item.amount)}
          </p>
          <dl className="detail-list">
            <div>
              <dt>Record</dt>
              <dd>{item.id}</dd>
            </div>
            <div>
              <dt>Category</dt>
              <dd>{item.category}</dd>
            </div>
            <div>
              <dt>Source</dt>
              <dd>Synthetic activity fixture</dd>
            </div>
            <div>
              <dt>Environment</dt>
              <dd>Simulation</dd>
            </div>
          </dl>
          <div className="modal-callout">
            {item.status === 'recovery'
              ? 'This is a preview of a payment that needs attention. A verified recovery timeline is not available yet. No actual merchant was paid.'
              : 'This sample history record does not represent a live payment or provider confirmation.'}
          </div>
        </>
      ),
    });
  }

  const activityTable = (
    <div className="table-wrap">
      <table>
        <caption className="sr-only">
          Synthetic activity history. These records do not represent live payments.
        </caption>
        <thead>
          <tr>
            <th>Transaction</th>
            <th>Amount</th>
            <th>Status</th>
            <th>Date</th>
            <th aria-label="Open details" />
          </tr>
        </thead>
        <tbody>
          {filteredActivity.map((item) => (
            <tr key={item.id}>
              <td>
                <button className="transaction-button" onClick={() => openActivity(item)}>
                  <span
                    className={`merchant-icon ${item.category === 'Funding' ? 'funding' : item.category === 'Shopping' ? 'shopping' : ''}`}
                  >
                    {item.initials}
                  </span>
                  <span>
                    <strong>{item.merchant}</strong>
                    <small>{item.category}</small>
                  </span>
                </button>
              </td>
              <td className={`table-amount ${item.direction === 'in' ? 'incoming' : ''}`}>
                {item.direction === 'in' ? '+' : '−'}
                {formatMoney(item.amount)}
              </td>
              <td>
                <Badge
                  tone={
                    item.status === 'completed'
                      ? 'green'
                      : item.status === 'recovery'
                        ? 'amber'
                        : ''
                  }
                >
                  <span className="badge-dot" />
                  {item.status === 'recovery'
                    ? 'Needs attention'
                    : item.status === 'completed'
                      ? 'Completed'
                      : 'Pending'}
                </Badge>
              </td>
              <td className="table-date">
                {new Intl.DateTimeFormat('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  timeZone: 'Asia/Kuala_Lumpur',
                }).format(new Date(item.date))}
                <small>Fixture date</small>
              </td>
              <td>
                <button
                  className="icon-button"
                  aria-label={`View ${item.merchant} details`}
                  onClick={() => openActivity(item)}
                >
                  <ArrowUpRight size={17} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!filteredActivity.length && (
        <div className="empty-results">
          <p>
            {search || filter !== 'all'
              ? 'No activity matches these filters.'
              : 'No sample activity recorded.'}
          </p>
          {(search || filter !== 'all') && (
            <button
              className="text-button"
              onClick={() => {
                setSearch('');
                setFilter('all');
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="app-shell">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        Skip to content
      </a>
      <aside
        ref={asideRef}
        id="primary-navigation"
        className={`sidebar ${mobileNav ? 'is-open' : ''}`}
        aria-label="Primary navigation"
      >
        <div className="sidebar-brand">
          <Brand />
          <button
            className="icon-button mobile-close"
            aria-label="Close navigation"
            onClick={() => setMobileNav(false)}
          >
            <X size={20} />
          </button>
        </div>
        <div className="workspace-label">YOUR WORKSPACE</div>
        <nav>
          {navigation.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={`nav-item ${view === id ? 'active' : ''}`}
              onClick={() => navigate(id)}
              aria-current={view === id ? 'page' : undefined}
            >
              <Icon size={20} />
              <span>{label}</span>
              {id === 'agent' && <span className="nav-ai">AI</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="journey-note">
            <div className="journey-note-icon">
              <Globe2 size={23} />
            </div>
            <strong>Explore with confidence.</strong>
            <p>
              Keep your travel money
              <br />
              in perspective.
            </p>
            <button onClick={() => navigate('trip')}>
              View your trip <ArrowRight size={15} />
            </button>
          </div>
          <button
            className="help-link"
            onClick={() =>
              setModal({
                title: 'About this local demo',
                content: (
                  <>
                    <p>
                      Review synthetic wallet balances, funding sources and trip preparation in this
                      local demo. Your session is saved on this computer.
                    </p>
                    <p>
                      QR assessment and local payment simulation are implemented. The assistant
                      requires a configured backend key; real T3 checks remain pending. Aurora
                      remains outside the demo runtime.
                    </p>
                    <div className="modal-callout">
                      All balances and activity are fixtures. Simulation — no funds moved.
                    </div>
                  </>
                ),
              })
            }
          >
            <CircleHelp size={19} />
            Help & information
            <ArrowUpRight size={15} />
          </button>
          <div className="profile-row">
            <span className="avatar">{data.persona.initials}</span>
            <span className="profile-name">
              <strong>{data.persona.name}</strong>
              <small>Fictional traveler</small>
            </span>
            <button
              className="icon-button"
              aria-label="Sign out of demo"
              onClick={() => void signOut()}
              disabled={clientState.signingOut || clientState.offline}
            >
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </aside>
      {mobileNav && (
        <button
          className="nav-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobileNav(false)}
        />
      )}
      <div className="app-body" inert={mobileNav}>
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-button mobile-menu"
              aria-label="Open navigation"
              aria-expanded={mobileNav}
              aria-controls="primary-navigation"
              onClick={() => setMobileNav(true)}
            >
              <Menu size={22} />
            </button>
            <span>Workspace</span>
            <span className="breadcrumb-slash">/</span>
            <strong>{selected.label}</strong>
          </div>
          <div className="topbar-right">
            <span className="local-label">
              <span className="status-dot" />
              Localhost
            </span>
            <span className="topbar-divider" />
            <span className="country-button" aria-label="Home currency: Malaysian ringgit">
              <span aria-hidden="true">🇲🇾</span> MYR
            </span>
          </div>
        </header>
        <div className="simulation-strip">
          <span>
            <span className="simulation-icon">i</span>Simulation — no funds moved.
          </span>
          <span className="strip-detail">
            Fictional accounts and activity<span className="strip-dot">·</span> Local development
          </span>
        </div>
        <main className="main-content" id="main-content" tabIndex={-1}>
          <DataStatus state={clientState} onRefresh={() => void refresh()} />
          <header className="page-heading">
            <div>
              <div className="eyebrow">
                {view === 'wallet' ? 'A WORLD OF POSSIBILITIES' : 'YOUR TRAVEL WORKSPACE'}
              </div>
              <h1>
                {view === 'wallet' ? (
                  <>
                    Good to see you, {data.persona.firstName}
                    <span className="greeting-dot">.</span>
                  </>
                ) : (
                  selected.label
                )}
              </h1>
              <p>
                {view === 'wallet'
                  ? 'Your travel money, all in one place. Where to next?'
                  : view === 'funding'
                    ? 'Your sources, with each balance in its own currency.'
                    : view === 'trip'
                      ? 'A little preparation goes a long way.'
                      : view === 'activity'
                        ? 'A clear view of your synthetic wallet history.'
                        : view === 'permissions'
                          ? 'Your information. Your permissions. Your control.'
                          : view === 'agent'
                            ? 'Useful guidance starts with reliable information.'
                            : 'Know your options before you confirm.'}
              </p>
            </div>
            {view === 'wallet' && (
              <button
                className="button primary"
                onClick={() => navigate('scan')}
                disabled={
                  Boolean(clientState.problem) || clientState.refreshing || clientState.signingOut
                }
                aria-describedby="workspace-data-status"
              >
                <ScanLine size={18} />
                Scan & pay
              </button>
            )}
          </header>

          {view === 'wallet' && (
            <>
              <div className="dashboard-grid">
                <section className="wallet-panel">
                  <div className="section-label">
                    <span>
                      <Wallet size={18} /> YOUR TRAVEL WALLET
                    </span>
                    <Badge tone="on-dark">SYNTHETIC ASSET</Badge>
                  </div>
                  <div className="wallet-amount-label">Available to spend in simulation</div>
                  <div className="wallet-amount">
                    {walletBalance ? formatMoney(data.wallet.available, false) : 'No wallet source'}
                    {walletBalance && <span>USDC</span>}
                  </div>
                  <div className="wallet-network">
                    <span className="network-symbol">$</span>USDC-like fixture<span>·</span>No chain
                    connected
                  </div>
                  <div className="wallet-bottom">
                    <div>
                      <span>Reserved</span>
                      <strong>
                        {walletBalance ? formatMoney(data.wallet.reserved) : 'Not recorded'}
                      </strong>
                    </div>
                    <div>
                      <span>Under recovery</span>
                      <strong>
                        {walletBalance ? formatMoney(data.wallet.underRecovery) : 'Not recorded'}
                      </strong>
                    </div>
                    <button className="wallet-source-button" onClick={sourceInfo}>
                      <Plus size={17} />
                      Funding sources
                    </button>
                  </div>
                  <div className="wallet-orbit orbit-one" />
                  <div className="wallet-orbit orbit-two" />
                  <Globe2 className="wallet-globe" size={165} strokeWidth={0.6} />
                </section>
                <TripSummary workspace={workspace} onOpen={() => navigate('trip')} />
              </div>
              <div className="metrics-row">
                <div className="metric">
                  <span className="metric-icon blue">
                    <Landmark size={19} />
                  </span>
                  <div>
                    <span>MYR account fixture</span>
                    <strong>
                      {bankBalance
                        ? formatMoney(toDisplayMoney(bankBalance.confirmed))
                        : 'No MYR source'}
                    </strong>
                  </div>
                  <Badge>{bankBalance ? 'Seeded' : 'Not recorded'}</Badge>
                </div>
                <div className="metric">
                  <span className="metric-icon amber">
                    <ArrowDownLeft size={19} />
                  </span>
                  <div>
                    <span>Pending funding</span>
                    <strong>
                      {bankBalance ? formatMoney(data.wallet.pending) : 'Not recorded'}
                    </strong>
                  </div>
                  <Badge tone="amber">Pending</Badge>
                </div>
                <button className="metric metric-button" onClick={() => navigate('permissions')}>
                  <span className="metric-icon teal">
                    <ShieldCheck size={20} />
                  </span>
                  <div>
                    <span>Privacy Passport</span>
                    <strong>Setup ahead</strong>
                  </div>
                  <ArrowUpRight size={18} />
                </button>
              </div>
              <div className="dashboard-lower">
                <section className="activity-panel">
                  <div className="section-heading">
                    <div>
                      <h2>Recent activity</h2>
                      <span>Sample history · no real transactions</span>
                    </div>
                    <button className="text-button" onClick={() => navigate('activity')}>
                      View all <ArrowRight size={16} />
                    </button>
                  </div>
                  {activityTable}
                </section>
                <aside className="readiness-panel">
                  <div className="section-heading">
                    <h2>Before you go</h2>
                    <span className="small-plane">
                      <Plane size={17} />
                    </span>
                  </div>
                  <p className="readiness-intro">
                    A few things to get your wallet
                    <br />
                    trip-ready.
                  </p>
                  <div className="checklist-item">
                    <span className="check-circle complete">
                      <Check size={13} />
                    </span>
                    <div>
                      <strong>Explore your travel wallet</strong>
                      <span>Your demo workspace is ready</span>
                    </div>
                  </div>
                  <button className="checklist-item" onClick={() => navigate('permissions')}>
                    <span className="check-circle">2</span>
                    <div>
                      <strong>Review private permissions</strong>
                      <span>T3 integration comes next</span>
                    </div>
                    <ArrowUpRight size={15} />
                  </button>
                  <button className="checklist-item" onClick={() => navigate('scan')}>
                    <span className="check-circle">3</span>
                    <div>
                      <strong>Understand local payments</strong>
                      <span>PromptPay assessment planned</span>
                    </div>
                    <ArrowUpRight size={15} />
                  </button>
                  <div className="assistant-teaser">
                    <Sparkles size={20} />
                    <strong>A little help along the way.</strong>
                    <p>
                      Your travel assistant will explain
                      <br />
                      options using your permitted data.
                    </p>
                    <button onClick={() => navigate('agent')}>
                      Meet your assistant <ArrowRight size={15} />
                    </button>
                  </div>
                </aside>
              </div>
            </>
          )}

          {view === 'activity' && (
            <SimulationActivity
              key={`${generationKey}:${workspace.session.csrfToken}`}
              workspace={workspace}
              disabled={Boolean(
                clientState.problem || clientState.offline || clientState.signingOut,
              )}
            />
          )}
          {view === 'activity' && (
            <section className="activity-panel full-activity">
              <div className="activity-controls">
                <div className="filter-tabs" role="group" aria-label="Filter activity">
                  {[
                    ['all', 'All activity'],
                    ['completed', 'Completed'],
                    ['pending', 'Pending'],
                    ['recovery', 'Needs attention'],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      className={filter === value ? 'selected' : ''}
                      onClick={() => setFilter(value)}
                      aria-pressed={filter === value}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="search-field">
                  <Search size={17} />
                  <input
                    placeholder="Search activity"
                    aria-label="Search activity"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                  {search && (
                    <button
                      className="icon-button"
                      aria-label="Clear activity search"
                      onClick={() => setSearch('')}
                    >
                      <X size={15} />
                    </button>
                  )}
                </label>
              </div>
              {activityTable}
              <div className="table-footer">
                {filteredActivity.length} synthetic records<span>{data.fixtureVersion}</span>
              </div>
            </section>
          )}

          {view === 'funding' && (
            <FundingSources
              key={generationKey}
              workspace={workspace}
              stale={Boolean(clientState.problem) || clientState.refreshing}
            />
          )}

          {view === 'trip' && (
            <TripReadiness
              workspace={workspace}
              onPermissions={() => navigate('permissions')}
              onFunding={() => navigate('funding')}
            />
          )}

          {view === 'permissions' && (
            <div className="feature-grid">
              <section className="content-card">
                <div className="big-feature-icon">
                  <ShieldCheck size={30} />
                </div>
                <Badge tone="amber">T3 NOT CONFIGURED</Badge>
                <h2>
                  Private by design.
                  <br />
                  Verified when connected.
                </h2>
                <p>
                  Privacy Passport will let a narrowly authorized agent check approved facts about a
                  synthetic profile without receiving the private record.
                </p>
                <div className="modal-callout">
                  No identity has been verified, no T3 grant has been created and no private check
                  has passed in this build.
                </div>
                <p className="muted">
                  No passport, identity number or other real document is needed for this demo.
                </p>
              </section>
              <section className="content-card">
                <h2>Clear permission boundaries</h2>
                {[
                  [
                    'Data access',
                    'Future T3 grants will name the agent, purpose, functions and expiry.',
                  ],
                  [
                    'Payment approval',
                    'A private-data grant does not authorize spending. Every simulation will require your review.',
                  ],
                  [
                    'Your control',
                    'Revocation must block future dependent checks. It cannot undo a submitted instruction.',
                  ],
                ].map(([title, description]) => (
                  <div className="permission-item" key={title}>
                    <ShieldCheck size={20} />
                    <div>
                      <strong>{title}</strong>
                      <p>{description}</p>
                    </div>
                  </div>
                ))}
                <Badge>Private checks unavailable</Badge>
              </section>
            </div>
          )}

          {view === 'scan' && (
            <ScanPay
              key={`${generationKey}:${workspace.session.csrfToken}`}
              workspace={workspace}
              onBalancesChanged={() => void reload()}
              unavailable={Boolean(
                clientState.problem ||
                clientState.refreshing ||
                clientState.signingOut ||
                clientState.offline,
              )}
            />
          )}
          {view === 'agent' && (
            <TravelAssistant
              key={`${generationKey}:${workspace.session.csrfToken}`}
              workspace={workspace}
              disabled={Boolean(
                clientState.problem || clientState.offline || clientState.signingOut,
              )}
              onNavigate={navigate}
              onPreferencesApplied={() => void reload()}
            />
          )}

          <footer className="page-footer">
            <span>
              <BadgeCheck size={14} />
              Synthetic data · {data.fixtureVersion}
            </span>
            <span>Built for the journey ahead.</span>
          </footer>
        </main>
      </div>
      {modal && modal.scopeKey === scopeKey && (
        <Modal title={modal.title} onClose={() => setModal(null)}>
          {modal.content}
        </Modal>
      )}
    </div>
  );
}
