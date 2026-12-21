import { reviewResponseSchema, type ReviewResponse } from '../../../packages/contracts/review.ts';
import type { Workspace } from '../../../packages/contracts/workspace.ts';
export class ReviewError extends Error {}
export async function reviewRequest(
  workspace: Workspace,
  signal: AbortSignal,
  body?: object,
  confirm = false,
): Promise<ReviewResponse> {
  const controller = new AbortController(),
    abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) controller.abort();
  const timeout = setTimeout(abort, 12000);
  try {
    const response = await fetch(`/api/v1/reviews${confirm ? '/confirm' : body ? '' : '/latest'}`, {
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
    if (!response.ok) {
      const code = value?.error?.code;
      throw new ReviewError(
        [
          'QUOTE_EXPIRED',
          'REVIEW_CHANGED',
          'QUOTE_CHANGED',
          'STALE_GENERATION',
          'CSRF_REJECTED',
        ].includes(code)
          ? 'This review expired or changed. Refresh your workspace and assess again before confirming.'
          : code === 'SESSION_REQUIRED'
            ? 'Your session ended. Re-enter the demo.'
            : code === 'INSUFFICIENT_AVAILABLE_FUNDS'
              ? 'Available funds changed. Assess again to get current routes.'
              : 'The local review could not be loaded. Retry with the same request.',
      );
    }
    const parsed = reviewResponseSchema.safeParse(value);
    if (
      !parsed.success ||
      (parsed.data.review &&
        (parsed.data.review.sessionId !== workspace.sessionId ||
          parsed.data.review.generation !== workspace.generation))
    )
      throw new ReviewError('The review is inconsistent. Refresh before continuing.');
    return parsed.data;
  } catch (error) {
    if (error instanceof ReviewError) throw error;
    throw new ReviewError('Cannot reach the local review service. Check the connection and retry.');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}
