'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { createDemoClient, initialWorkspaceState, WorkspaceStore } from './demo-client.ts';

export function useWorkspace() {
  const [store] = useState(() => new WorkspaceStore(createDemoClient()));
  const state = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    () => initialWorkspaceState,
  );
  useEffect(() => {
    if (navigator.onLine === false) store.offline();
    else void store.refresh();
    const online = () => void store.refresh();
    const offline = () => store.offline();
    const visible = () => {
      if (document.visibilityState === 'visible' && store.getSnapshot().workspace)
        void store.refresh();
    };
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', visible);
    return () => {
      store.cancel();
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [store]);
  useEffect(() => {
    if (!state.workspace) return;
    const duration =
      Date.parse(state.workspace.session.expiresAt) - Date.parse(state.workspace.readAt);
    const timer = window.setTimeout(store.expire, Math.max(0, duration));
    return () => window.clearTimeout(timer);
  }, [store, state.workspace]);
  return {
    state,
    refresh: () => store.refresh(),
    enter: (accessCode?: string) => store.refresh(true, accessCode),
    signOut: () => store.signOut(),
  };
}

export const views = [
  'wallet',
  'funding',
  'trip',
  'scan',
  'agent',
  'activity',
  'permissions',
] as const;
export type View = (typeof views)[number];
const subscribe = (listener: () => void) => {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
};
function currentView(): View {
  const value = window.location.hash.slice(1);
  return views.includes(value as View) ? (value as View) : 'wallet';
}
export function useWorkspaceView(): [View, (view: View) => void] {
  const view = useSyncExternalStore(subscribe, currentView, () => 'wallet' as View);
  return [
    view,
    (next) => {
      window.location.hash = next;
    },
  ];
}
