import {
  assistantStateSchema,
  assistantRunSchema,
  preferencesSchema,
  type AgentRequest,
} from '../../../packages/contracts/assistant.ts';
import type { Workspace } from '../../../packages/contracts/workspace.ts';
const messages: Record<string, string> = {
  AGENT_DAILY_LIMIT:
    'The configured daily AI cap has been reached. Deterministic findings remain available.',
  AGENT_BUSY: 'A run is already in progress. Refresh saved status instead of starting another.',
  CONTEXT_REQUIRED: 'Assess a QR or run a payment simulation first for this workflow.',
  CONTEXT_NOT_OWNED: 'The selected context is no longer available in this session.',
  PREFERENCE_VERSION_CHANGED:
    'Preferences changed or the proposal expired. Prepare and review a fresh proposal.',
  PREFERENCE_REQUEST_UNSUPPORTED: 'Choose one of the supported preference requests shown below.',
  STALE_GENERATION: 'The demo was reset. Refresh before starting another run.',
  SESSION_REQUIRED: 'Your demo session has ended. Enter again.',
  CSRF_REJECTED: 'Your session changed. Refresh before continuing.',
};
export function createAssistantClient(fetcher: typeof fetch = fetch) {
  async function request(workspace: Workspace, path: string, signal: AbortSignal, body?: object) {
    const abort = new AbortController(),
      cancel = () => abort.abort();
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    const timer = setTimeout(cancel, body ? 55000 : 12000);
    try {
      const response = await fetcher(`/api/v1${path}`, {
        method: body ? 'POST' : 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: abort.signal,
        ...(body
          ? {
              headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': workspace.session.csrfToken,
              },
              body: JSON.stringify({ ...body, generation: workspace.generation }),
            }
          : {}),
      });
      const value = await response.json();
      if (!response.ok)
        throw new Error(
          messages[value?.error?.code] ??
            'The assistant request could not finish. Refresh saved status before retrying.',
        );
      const schema =
        path === '/assistant'
          ? assistantStateSchema
          : path === '/assistant/runs'
            ? assistantRunSchema
            : preferencesSchema;
      const result = schema.safeParse(value);
      if (
        !result.success ||
        result.data.sessionId !== workspace.sessionId ||
        result.data.generation !== workspace.generation
      )
        throw new Error('The assistant returned inconsistent data. Refresh before continuing.');
      return result.data;
    } catch (error) {
      if (signal.aborted) throw error;
      if (
        error instanceof Error &&
        !['TypeError', 'AbortError', 'SyntaxError'].includes(error.name)
      )
        throw error;
      throw new Error(
        'Cannot reach the local assistant. Refresh saved status; no AI request is automatically retried.',
        { cause: error },
      );
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    }
  }
  return {
    async load(workspace: Workspace, signal: AbortSignal) {
      return assistantStateSchema.parse(await request(workspace, '/assistant', signal));
    },
    async run(workspace: Workspace, signal: AbortSignal, body: Omit<AgentRequest, 'generation'>) {
      return assistantRunSchema.parse(await request(workspace, '/assistant/runs', signal, body));
    },
    async apply(
      workspace: Workspace,
      signal: AbortSignal,
      body: { key: string; proposalRef: string; expectedVersion: number; confirm: true },
    ) {
      return preferencesSchema.parse(await request(workspace, '/preferences/apply', signal, body));
    },
  };
}
export const assistantClient = createAssistantClient();
