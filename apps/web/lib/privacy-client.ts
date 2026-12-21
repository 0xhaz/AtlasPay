import { privacyStateSchema, privateCheckSchema } from '../../../packages/contracts/privacy.ts';
import type { Workspace } from '../../../packages/contracts/workspace.ts';
const messages: Record<string, string> = {
  PRIVATE_CHECK_INTERVAL:
    'The shared synthetic policy allows one check per minute. Wait before starting another.',
  PRIVATE_DAILY_LIMIT: 'The configured daily private-check budget has been reached.',
  SESSION_REQUIRED: 'Your demo session ended. Enter again.',
  CSRF_REJECTED: 'Your session changed. Refresh the workspace.',
  STALE_GENERATION: 'The demo was reset. Refresh before requesting a check.',
};
export function createPrivacyClient(fetcher: typeof fetch = fetch) {
  async function request(workspace: Workspace, signal: AbortSignal, key?: string) {
    let response: Response;
    try {
      response = await fetcher(`/api/v1/privacy${key ? '/check' : ''}`, {
        method: key ? 'POST' : 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
        ...(key
          ? {
              headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': workspace.session.csrfToken,
              },
              body: JSON.stringify({
                generation: workspace.generation,
                key,
                acknowledgeSynthetic: true,
              }),
            }
          : {}),
      });
    } catch {
      throw new Error(
        key
          ? 'The check response was lost. Refresh saved status; no request is automatically retried.'
          : 'Private-check status is unavailable. Retry a read when connected.',
      );
    }
    const raw = await response.json();
    if (!response.ok)
      throw new Error(
        messages[raw?.error?.code] ??
          'Private-check request was unavailable. No eligibility conclusion was accepted.',
      );
    const value = key ? privateCheckSchema.parse(raw) : privacyStateSchema.parse(raw);
    if (value.sessionId !== workspace.sessionId || value.generation !== workspace.generation)
      throw new Error('Private-check scope mismatch. Refresh the workspace.');
    return value;
  }
  return {
    load: async (w: Workspace, s: AbortSignal) => privacyStateSchema.parse(await request(w, s)),
    check: async (w: Workspace, s: AbortSignal, key: string) =>
      privateCheckSchema.parse(await request(w, s, key)),
  };
}
export const privacyClient = createPrivacyClient();
