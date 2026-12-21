import {
  simulationDetailSchema,
  simulationListSchema,
  type SimulationDetail,
} from '../../../packages/contracts/simulation.ts';
import type { Workspace } from '../../../packages/contracts/workspace.ts';
const messages: Record<string, string> = {
  PAYMENT_ALREADY_TRACKED:
    'This QR obligation already has a payment or unresolved attempt. Open the original record in Activity; do not pay again.',
  APPROVAL_USED: 'This review has already been used. Reload its saved simulation in Activity.',
  APPROVAL_REQUIRED: 'Confirm the simulation review before starting a scenario.',
  STALE_GENERATION: 'The demo was reset. Refresh your workspace before continuing.',
  SESSION_REQUIRED: 'Your session has ended. Enter the demo again.',
  INSUFFICIENT_AVAILABLE_FUNDS: 'Available funds changed. Assess and review again.',
  SCENARIO_MISMATCH: 'This scenario does not match the assessed QR.',
  CSRF_REJECTED: 'Your session changed. Refresh the workspace.',
  PRIVATE_CHECK_STALE_OR_UNAVAILABLE:
    'The saved private check is expired, replaced or unavailable. Explicitly run a fresh check in Privacy Passport.',
  PRIVATE_CHECK_NOT_APPLICABLE:
    'Personal QR and quote-expiry scenarios do not consume private readiness evidence.',
};
export function createSimulationClient(fetcher: typeof fetch = fetch) {
  async function request(workspace: Workspace, signal: AbortSignal, body?: object) {
    const controller = new AbortController(),
      abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const timer = setTimeout(abort, 12000);
    try {
      const response = await fetcher(`/api/v1/simulations${body ? '/scenarios' : ''}`, {
        method: body ? 'POST' : 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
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
            'The simulator could not complete this request. Refresh status before retrying.',
        );
      const parsed = body
        ? simulationDetailSchema.safeParse(value)
        : simulationListSchema.safeParse(value);
      if (
        !parsed.success ||
        parsed.data.sessionId !== workspace.sessionId ||
        parsed.data.generation !== workspace.generation
      )
        throw new Error('The simulation response is inconsistent. Refresh your workspace.');
      return parsed.data;
    } catch (error) {
      if (signal.aborted) throw error;
      if (
        error instanceof Error &&
        error.name !== 'TypeError' &&
        error.name !== 'AbortError' &&
        error.name !== 'SyntaxError'
      )
        throw error;
      throw new Error(
        'Cannot reach the local simulator. Refresh status before retrying; no action is queued in this browser.',
        { cause: error },
      );
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }
  return {
    async list(workspace: Workspace, signal: AbortSignal) {
      const response = await request(workspace, signal);
      if (!('simulations' in response)) throw new Error('Invalid simulation list.');
      return response.simulations;
    },
    async start(
      workspace: Workspace,
      signal: AbortSignal,
      input: { reviewRef: string; scenarioId: string; key: string; privateCheckRef?: string },
    ): Promise<SimulationDetail> {
      const response = await request(workspace, signal, input);
      if (!('run' in response)) throw new Error('Invalid simulation detail.');
      return response;
    },
  };
}
export const simulationClient = createSimulationClient();
