import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractExamples } from '../packages/fixtures/contract-examples.ts';
import { workspaceSchema, type Workspace } from '../packages/contracts/workspace.ts';
import {
  DemoApiError,
  WorkspaceStore,
  createDemoClient,
  type WorkspaceTransport,
} from '../apps/web/lib/demo-client.ts';
import {
  findSourceBalance,
  projectDashboard,
  preparationFindings,
} from '../packages/domain/workspace-view.ts';
import { quantity } from '../packages/domain/quantities.ts';

const fixture = () => workspaceSchema.parse(structuredClone(contractExamples.Workspace));
function generation(value: number): Workspace {
  const workspace = fixture();
  workspace.generation = value;
  workspace.session.generation = value;
  for (const child of [
    ...workspace.sources,
    ...workspace.balances,
    ...(workspace.trip ? [workspace.trip] : []),
  ])
    child.generation = value;
  return workspaceSchema.parse(workspace);
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function transport(load: WorkspaceTransport['load']): WorkspaceTransport {
  return { load, enter: async () => ({}), leave: async () => ({ signedOut: true }) };
}

test('workspace contract rejects cross-generation, duplicate and mismatched source snapshots', () => {
  const mismatch = fixture();
  mismatch.session.generation = 2;
  assert.equal(workspaceSchema.safeParse(mismatch).success, false);
  const duplicate = fixture();
  duplicate.sources.push(duplicate.sources[0]);
  assert.equal(workspaceSchema.safeParse(duplicate).success, false);
  const wrongAsset = fixture();
  wrongAsset.sources[0].assetId = 'fiat:MYR';
  assert.equal(workspaceSchema.safeParse(wrongAsset).success, false);
  const nested = fixture();
  nested.balances[0].generation = 2;
  assert.equal(workspaceSchema.safeParse(nested).success, false);
});
test('presentation preserves exact atomic units, maps sources by identity and tolerates empty data', () => {
  const workspace = fixture();
  workspace.balances[0].available = quantity('fixture:usdc', '426000001');
  workspace.balances[0].confirmed = quantity('fixture:usdc', '450000001');
  workspace.sources.unshift({
    ...workspace.sources[0],
    id: 'bank_reordered',
    type: 'bank',
    assetId: 'fiat:MYR',
    name: 'Bank fixture',
  });
  workspace.balances.unshift({
    ...workspace.balances[0],
    accountRef: 'bank_reordered',
    assetId: 'fiat:MYR',
    confirmed: quantity('fiat:MYR', '700'),
    available: quantity('fiat:MYR', '650'),
    pending: quantity('fiat:MYR', '200'),
    reserved: quantity('fiat:MYR', '50'),
    underRecovery: quantity('fiat:MYR', '0'),
  });
  assert.equal(projectDashboard(workspace).wallet.available.minor, '426000001');
  assert.equal(projectDashboard(workspace).wallet.available.exponent, 6);
  assert.deepEqual(
    findSourceBalance(workspace, 'bank', 'fiat:MYR')!.confirmed,
    quantity('fiat:MYR', '700'),
  );
  const empty = workspaceSchema.parse({
    ...fixture(),
    sources: [],
    balances: [],
    trip: null,
    activity: [],
  });
  assert.equal(findSourceBalance(empty, 'wallet', 'fixture:usdc'), undefined);
  assert.equal(projectDashboard(empty).sources.length, 0);
  assert.equal(preparationFindings(empty)[0].status, 'Action required');
  assert.ok(
    preparationFindings(fixture()).some(
      (item) => item.id === 'identity' && item.status === 'Unavailable',
    ),
  );
});
test('late responses cannot replace a more recent reset generation', async () => {
  const first = deferred<Workspace>(),
    second = deferred<Workspace>();
  let calls = 0;
  const store = new WorkspaceStore(
    transport(() => (++calls === 1 ? first.promise : second.promise)),
  );
  const old = store.refresh(),
    latest = store.refresh();
  second.resolve(generation(2));
  await latest;
  first.resolve(generation(1));
  await old;
  assert.equal(store.getSnapshot().workspace!.generation, 2);
});
test('unavailable refresh retains and marks the previous snapshot; session expiry clears it', async () => {
  let mode = 'ready';
  const store = new WorkspaceStore(
    transport(async () => {
      if (mode === 'unavailable') throw new DemoApiError('SERVICE_UNAVAILABLE', 503);
      if (mode === 'expired') throw new DemoApiError('SESSION_REQUIRED', 401);
      return fixture();
    }),
  );
  await store.refresh();
  mode = 'unavailable';
  await store.refresh();
  assert.equal(store.getSnapshot().phase, 'ready');
  assert.ok(store.getSnapshot().workspace);
  assert.equal(store.getSnapshot().problem!.code, 'SERVICE_UNAVAILABLE');
  mode = 'expired';
  await store.refresh();
  assert.equal(store.getSnapshot().phase, 'expired');
  assert.equal(store.getSnapshot().workspace, null);
});
test('offline cancellation ignores in-flight data and never replays an entry mutation', async () => {
  const pending = deferred<Workspace>();
  let enterCalls = 0;
  const store = new WorkspaceStore({
    ...transport(() => pending.promise),
    enter: async () => {
      enterCalls++;
    },
  });
  const request = store.refresh();
  store.offline();
  pending.resolve(fixture());
  await request;
  assert.equal(store.getSnapshot().offline, true);
  assert.equal(store.getSnapshot().workspace, null);
  assert.equal(enterCalls, 0);
});
test('ordinary restoration does not create a session; entry is a deliberate action and is deduplicated', async () => {
  let enterCalls = 0;
  let exists = false;
  const entering = deferred<unknown>();
  const store = new WorkspaceStore({
    ...transport(async () => {
      if (!exists) throw new DemoApiError('SESSION_REQUIRED', 401);
      return fixture();
    }),
    enter: async () => {
      enterCalls++;
      await entering.promise;
      exists = true;
    },
  });
  await store.refresh();
  assert.equal(store.getSnapshot().phase, 'entry');
  assert.equal(enterCalls, 0);
  const first = store.refresh(true),
    second = store.refresh(true);
  entering.resolve({});
  await Promise.all([first, second]);
  assert.equal(enterCalls, 1);
  assert.equal(store.getSnapshot().phase, 'ready');
});
test('sign-out blocks concurrent refresh and clears the workspace using its current CSRF token', async () => {
  const leaving = deferred<unknown>();
  let csrf = '';
  let loadCalls = 0;
  const store = new WorkspaceStore({
    ...transport(async () => {
      loadCalls++;
      return fixture();
    }),
    leave: async (token) => {
      csrf = token;
      return leaving.promise;
    },
  });
  await store.refresh();
  const signout = store.signOut();
  await store.refresh();
  assert.equal(loadCalls, 1);
  assert.equal(store.getSnapshot().signingOut, true);
  leaving.resolve({});
  await signout;
  assert.equal(csrf, fixture().session.csrfToken);
  assert.equal(store.getSnapshot().workspace, null);
  assert.equal(store.getSnapshot().phase, 'entry');
});
test('client validates response schemas and uses same-origin non-cached requests', async () => {
  let path = '',
    options: RequestInit | undefined;
  const fetcher = (async (input, init) => {
    path = String(input);
    options = init;
    return new Response(JSON.stringify(fixture()), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  await createDemoClient(fetcher).load(new AbortController().signal);
  assert.equal(path, '/api/v1/workspace');
  assert.equal(options!.credentials, 'same-origin');
  assert.equal(options!.cache, 'no-store');
  const invalid = (async () =>
    new Response(JSON.stringify({ ...fixture(), environment: 'live' }), {
      status: 200,
    })) as typeof fetch;
  await assert.rejects(
    createDemoClient(invalid).load(new AbortController().signal),
    /inconsistent data/,
  );
});
