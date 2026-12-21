import type { Workspace } from '../contracts/workspace.ts';
import type { Dashboard } from '../contracts/index.ts';
import { quantity, toDisplayMoney, unitsOf } from './quantities.ts';

export function findSourceBalance(
  workspace: Workspace,
  type: Workspace['sources'][number]['type'],
  asset: string,
) {
  const source = workspace.sources.find(
    (source) => source.type === type && source.assetId === asset,
  );
  return workspace.balances.find((balance) => balance.accountRef === source?.id);
}
export function projectDashboard(workspace: Workspace): Dashboard {
  const wallet = findSourceBalance(workspace, 'wallet', 'fixture:usdc'),
    bank = findSourceBalance(workspace, 'bank', 'fiat:MYR');
  return {
    environment: 'simulation',
    fixtureVersion: workspace.fixtureVersion,
    observedAt: workspace.logicalTime,
    persona: workspace.persona,
    trip: workspace.trip
      ? {
          id: workspace.trip.id,
          city: workspace.trip.city,
          country: 'Thailand',
          durationDays: workspace.trip.durationDays,
          status: 'planning',
          budget: toDisplayMoney(workspace.trip.budget),
        }
      : {
          id: 'no_trip',
          city: 'No trip',
          country: '',
          durationDays: 0,
          status: 'planning',
          budget: toDisplayMoney(quantity('fiat:THB', '0')),
        },
    wallet: {
      assetId: 'fixture:usdc',
      available: toDisplayMoney(wallet?.available ?? quantity('fixture:usdc', '0')),
      reserved: toDisplayMoney(wallet?.reserved ?? quantity('fixture:usdc', '0')),
      pending: toDisplayMoney(bank?.pending ?? quantity('fiat:MYR', '0')),
      underRecovery: toDisplayMoney(wallet?.underRecovery ?? quantity('fixture:usdc', '0')),
    },
    sources: workspace.sources
      .filter((source) => source.type !== 'conversion')
      .map((source) => ({
        id: source.id,
        name: source.name,
        type: source.type as 'wallet' | 'bank' | 'card',
        maskedRef: source.maskedRef,
        balance: toDisplayMoney(
          workspace.balances.find((balance) => balance.accountRef === source.id)!.confirmed,
        ),
        status: 'fixture',
      })),
    activity: workspace.activity,
    integrations: workspace.integrations,
  };
}
export function preparationFindings(workspace: Workspace) {
  const wallet = findSourceBalance(workspace, 'wallet', 'fixture:usdc');
  return [
    {
      id: 'funds',
      title: 'Travel wallet funds',
      status:
        wallet && unitsOf(wallet.available) > 0n ? 'Available in simulation' : 'Action required',
      tone: wallet && unitsOf(wallet.available) > 0n ? 'green' : 'amber',
      description: wallet
        ? 'Review the available amount separately from reserved funds. This is a synthetic balance.'
        : 'No travel wallet source is recorded in this demo.',
    },
    {
      id: 'identity',
      title: 'Private readiness check',
      status: workspace.integrations.t3 === 'configured' ? 'Check available' : 'Unavailable',
      tone: 'amber',
      description:
        workspace.integrations.t3 === 'configured'
          ? 'T3 testnet is configured. Open Privacy Passport and explicitly run a check; identity remains unverified.'
          : 'No private policy provider is configured. No identity has been verified.',
    },
    {
      id: 'merchant',
      title: 'Merchant support',
      status: 'Not assessed',
      tone: '',
      description:
        'A supported QR format alone will not prove merchant acceptance. Assessment is still in development.',
    },
    {
      id: 'budget',
      title: 'Trip budget',
      status: workspace.trip ? 'Planning only' : 'Not set',
      tone: '',
      description:
        'The trip budget is a planning fixture. No conversion rate or affordability comparison has been verified.',
    },
  ];
}
