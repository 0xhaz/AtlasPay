'use client';
import { ArrowRight, ArrowUpRight, MapPin, Plane } from 'lucide-react';
import type { Workspace } from '../../../packages/contracts/workspace.ts';
import { formatMoney } from '../../../packages/domain/money.ts';
import { toDisplayMoney } from '../../../packages/domain/quantities.ts';
import { preparationFindings } from '../../../packages/domain/workspace-view.ts';

export function TripSummary({ workspace, onOpen }: { workspace: Workspace; onOpen: () => void }) {
  const trip = workspace.trip;
  if (!trip)
    return (
      <section className="trip-card no-trip">
        <Plane size={28} />
        <h2>No trip planned</h2>
        <p>No itinerary is recorded in this demo.</p>
        <button className="text-button" onClick={onOpen}>
          View trip readiness <ArrowRight size={16} />
        </button>
      </section>
    );
  return (
    <section className="trip-card">
      <div className="trip-art">
        <div className="trip-art-grid" />
        <span className="trip-art-kicker">YOUR NEXT CHAPTER</span>
        <div className="thai-skyline" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
          <span />
        </div>
        <div className="trip-art-title">
          {trip.city}
          <span>THAILAND / FICTIONAL ITINERARY</span>
        </div>
        <span className="trip-plane">
          <Plane size={25} />
        </span>
      </div>
      <div className="trip-card-content">
        <div>
          <strong>A little room to explore</strong>
          <span>
            <MapPin size={13} />
            {trip.city}, Thailand<i>·</i>
            {trip.durationDays} days
          </span>
        </div>
        <button
          className="icon-button circle"
          aria-label={`View ${trip.city} trip`}
          onClick={onOpen}
        >
          <ArrowUpRight size={19} />
        </button>
      </div>
    </section>
  );
}
export function TripReadiness({
  workspace,
  onPermissions,
  onFunding,
}: {
  workspace: Workspace;
  onPermissions: () => void;
  onFunding: () => void;
}) {
  const trip = workspace.trip;
  if (!trip)
    return (
      <section className="content-card empty-state">
        <Plane size={32} />
        <h2>No trip recorded</h2>
        <p>
          Trip readiness needs a saved destination and itinerary. This demo has no trip in the
          current workspace.
        </p>
        <button className="button secondary" onClick={onFunding}>
          Review funding sources <ArrowRight size={16} />
        </button>
      </section>
    );
  return (
    <div className="feature-grid">
      <section className="content-card">
        <div className="big-feature-icon">
          <Plane size={30} />
        </div>
        <span className="badge blue">FICTIONAL ITINERARY</span>
        <h2>
          {trip.durationDays} days in {trip.city}.
        </h2>
        <p>
          A Malaysia-resident traveler exploring Thailand. Registered-merchant PromptPay is the
          planned QR example; acceptance has not been established.
        </p>
        <dl className="detail-list">
          <div>
            <dt>Destination</dt>
            <dd>{trip.city}, Thailand</dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{trip.durationDays} days</dd>
          </div>
          <div>
            <dt>Planning budget</dt>
            <dd>{formatMoney(toDisplayMoney(trip.budget))}</dd>
          </div>
          <div>
            <dt>Dates</dt>
            <dd>Fictional · anchored to demo time</dd>
          </div>
        </dl>
        <div className="modal-callout">
          The trip budget is a planning assumption. Wallet balances in other currencies cannot be
          compared with it without a reviewed conversion rate.
        </div>
        <button className="button secondary" onClick={onFunding}>
          Review funding sources <ArrowRight size={16} />
        </button>
      </section>
      <section className="content-card">
        <h2>Before you go</h2>
        <p>
          These findings describe this demo’s current evidence. They are not an eligibility or
          payment guarantee.
        </p>
        {preparationFindings(workspace).map((finding) => (
          <div className="readiness-task" key={finding.id}>
            <span className={`badge ${finding.tone}`}>{finding.status}</span>
            <strong>{finding.title}</strong>
            <p>{finding.description}</p>
          </div>
        ))}
        <button className="button secondary" onClick={onPermissions}>
          Review permissions <ArrowRight size={16} />
        </button>
      </section>
    </div>
  );
}
