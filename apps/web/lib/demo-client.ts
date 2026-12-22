import { sessionSchema } from '../../../packages/contracts/core.ts';
import { workspaceSchema, type Workspace } from '../../../packages/contracts/workspace.ts';

export class DemoApiError extends Error {
  constructor(
    public readonly code: string,
    public readonly status = 0,
  ) {
    super(
      code === 'SESSION_REQUIRED'
        ? 'Your demo session has ended. Enter again to continue.'
        : code === 'DEMO_ACCESS_REQUIRED'
          ? 'Enter a valid demo access code to continue.'
          : code === 'DEMO_ENTRY_LIMIT'
            ? 'Demo entry is busy or its daily limit has been reached. Try again later.'
            : code === 'STALE_GENERATION'
              ? 'The demo changed while loading. Refresh to get the latest state.'
              : code === 'OFFLINE'
                ? 'Your browser is offline. The last loaded information may be out of date.'
                : code === 'INVALID_RESPONSE'
                  ? 'The demo returned inconsistent data. Refresh before continuing.'
                  : code === 'REQUEST_TIMEOUT'
                    ? 'The demo took too long to respond. Try refreshing.'
                    : 'Cannot reach the demo service. Try reconnecting shortly.',
    );
  }
}
export type WorkspaceTransport = {
  load: (signal: AbortSignal) => Promise<Workspace>;
  enter: (signal: AbortSignal, accessCode?: string) => Promise<unknown>;
  leave: (csrf: string, signal: AbortSignal) => Promise<unknown>;
};
export function createDemoClient(fetcher: typeof fetch = fetch): WorkspaceTransport {
  async function request(path: string, signal: AbortSignal, init: RequestInit = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) controller.abort();
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 12000);
    try {
      const response = await fetcher(`/api${path}`, {
        ...init,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new DemoApiError(
          response.status === 401
            ? 'SESSION_REQUIRED'
            : typeof payload?.error?.code === 'string'
              ? payload.error.code
              : 'SERVICE_UNAVAILABLE',
          response.status,
        );
      }
      try {
        return await response.json();
      } catch {
        throw new DemoApiError('INVALID_RESPONSE');
      }
    } catch (error) {
      if (signal.aborted) throw error;
      if (timedOut) throw new DemoApiError('REQUEST_TIMEOUT');
      if (error instanceof DemoApiError) throw error;
      throw new DemoApiError('SERVICE_UNAVAILABLE');
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
    }
  }
  return {
    async load(signal) {
      const value = await request('/v1/workspace', signal);
      const parsed = workspaceSchema.safeParse(value);
      if (!parsed.success) throw new DemoApiError('INVALID_RESPONSE');
      return parsed.data;
    },
    async enter(signal, accessCode) {
      const value = await request('/v1/demo/sessions', signal, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(accessCode ? { accessCode } : {}),
      });
      if (!sessionSchema.safeParse(value).success) throw new DemoApiError('INVALID_RESPONSE');
      return value;
    },
    leave(csrf, signal) {
      return request('/v1/demo/session', signal, {
        method: 'DELETE',
        headers: { 'X-CSRF-Token': csrf },
      });
    },
  };
}

export type WorkspaceState = {
  phase: 'loading' | 'entry' | 'ready' | 'expired' | 'error';
  workspace: Workspace | null;
  refreshing: boolean;
  signingOut: boolean;
  offline: boolean;
  problem: DemoApiError | null;
  notice: string | null;
};
export const initialWorkspaceState: WorkspaceState = {
  phase: 'loading',
  workspace: null,
  refreshing: false,
  signingOut: false,
  offline: false,
  problem: null,
  notice: null,
};
export class WorkspaceStore {
  private value: WorkspaceState = initialWorkspaceState;
  private listeners = new Set<() => void>();
  private sequence = 0;
  private controller: AbortController | null = null;
  constructor(private readonly transport: WorkspaceTransport) {}
  getSnapshot = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private set(value: WorkspaceState) {
    this.value = value;
    for (const listener of this.listeners) listener();
  }
  cancel = () => {
    this.sequence++;
    this.controller?.abort();
  };
  async refresh(enter = false, accessCode?: string) {
    if (this.value.signingOut || (enter && this.value.refreshing)) return;
    this.cancel();
    const sequence = this.sequence,
      controller = new AbortController();
    this.controller = controller;
    const previous = this.value.workspace;
    this.set({
      ...this.value,
      phase: previous ? 'ready' : 'loading',
      refreshing: true,
      problem: null,
    });
    try {
      if (enter) await this.transport.enter(controller.signal, accessCode);
      const workspace = workspaceSchema.parse(await this.transport.load(controller.signal));
      if (sequence !== this.sequence) return;
      this.set({
        phase: 'ready',
        workspace,
        refreshing: false,
        signingOut: false,
        offline: false,
        problem: null,
        notice:
          previous && previous.generation !== workspace.generation
            ? 'The demo was reset. The latest balances are now shown.'
            : null,
      });
    } catch (error) {
      if (sequence !== this.sequence) return;
      const problem = error instanceof DemoApiError ? error : new DemoApiError('INVALID_RESPONSE');
      if (problem.code === 'SESSION_REQUIRED') {
        this.set({
          ...initialWorkspaceState,
          phase: previous || enter ? 'expired' : 'entry',
          problem: previous || enter ? problem : null,
        });
        return;
      }
      if (!previous && ['DEMO_ACCESS_REQUIRED', 'DEMO_ENTRY_LIMIT'].includes(problem.code)) {
        this.set({ ...initialWorkspaceState, phase: 'entry', problem });
        return;
      }
      this.set({
        ...this.value,
        phase: previous ? 'ready' : 'error',
        workspace: previous,
        refreshing: false,
        problem,
      });
    }
  }
  expire = () => {
    this.cancel();
    this.set({
      ...initialWorkspaceState,
      phase: 'expired',
      problem: new DemoApiError('SESSION_REQUIRED'),
    });
  };
  offline = () => {
    this.cancel();
    this.set({
      ...this.value,
      phase: this.value.workspace ? 'ready' : 'error',
      offline: true,
      refreshing: false,
      signingOut: false,
      problem: new DemoApiError('OFFLINE'),
    });
  };
  async signOut() {
    const workspace = this.value.workspace;
    if (!workspace || this.value.signingOut || this.value.offline) return false;
    this.cancel();
    const sequence = this.sequence,
      controller = new AbortController();
    this.controller = controller;
    this.set({ ...this.value, signingOut: true, problem: null });
    try {
      await this.transport.leave(workspace.session.csrfToken, controller.signal);
      if (sequence !== this.sequence) return false;
      this.set({ ...initialWorkspaceState, phase: 'entry' });
      return true;
    } catch (error) {
      if (sequence !== this.sequence) return false;
      const problem =
        error instanceof DemoApiError ? error : new DemoApiError('SERVICE_UNAVAILABLE');
      if (problem.code === 'SESSION_REQUIRED') this.expire();
      else this.set({ ...this.value, signingOut: false, problem });
      return false;
    }
  }
}
