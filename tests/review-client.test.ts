import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractExamples } from '../packages/fixtures/contract-examples.ts';
import { workspaceSchema } from '../packages/contracts/workspace.ts';
import { reviewResponseSchema } from '../packages/contracts/review.ts';
import { reviewRequest } from '../apps/web/lib/review-client.ts';
import { importQr, qrDetector } from '../apps/web/lib/qr-capture.ts';

test('review transport stays same-origin, carries CSRF/generation and validates ownership', async (t) => {
  const workspace = workspaceSchema.parse(contractExamples.Workspace);
  let response: unknown = contractExamples.ReviewResponse;
  let status = 200;
  let captured: { url: string; init?: RequestInit } | null = null;
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    captured = { url, init };
    return new Response(JSON.stringify(response), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  const signal = new AbortController().signal;
  await reviewRequest(workspace, signal, { qr: 'fixture', key: 'key' });
  assert.equal(captured!.url, '/api/v1/reviews');
  assert.equal(captured!.init!.credentials, 'same-origin');
  assert.equal(captured!.init!.cache, 'no-store');
  assert.equal(
    (captured!.init!.headers as Record<string, string>)['X-CSRF-Token'],
    workspace.session.csrfToken,
  );
  assert.equal(JSON.parse(captured!.init!.body as string).generation, workspace.generation);
  await reviewRequest(workspace, signal);
  assert.equal(captured!.url, '/api/v1/reviews/latest');
  assert.equal(captured!.init!.method, 'GET');
  response = {
    ...contractExamples.ReviewResponse,
    review: { ...contractExamples.Review, sessionId: '00000000-0000-4000-8000-000000000099' },
  };
  await assert.rejects(reviewRequest(workspace, signal), /inconsistent/);
  response = { error: { code: 'QUOTE_EXPIRED' } };
  status = 409;
  await assert.rejects(reviewRequest(workspace, signal), /expired or changed/);
});
test('review response rejects an approval without its matching review', () => {
  assert.equal(
    reviewResponseSchema.safeParse({
      ...contractExamples.ReviewResponse,
      approval: contractExamples.SimulationApproval,
    }).success,
    false,
  );
});
test('bounded local imports support text and give explicit decoder/size fallbacks', async () => {
  assert.equal(
    await importQr(new File(['fixture text'], 'qr.txt', { type: 'text/plain' })),
    'fixture text',
  );
  await assert.rejects(
    importQr(new File(['x'.repeat(1025)], 'qr.txt', { type: 'text/plain' })),
    /1,024/,
  );
  await assert.rejects(
    importQr(new File(['data'], 'qr.svg', { type: 'image/svg+xml' })),
    /PNG\/JPEG/,
  );
  await assert.rejects(
    importQr(new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'qr.png', { type: 'image/png' })),
    /2 MB/,
  );
  await assert.rejects(qrDetector(), /cannot decode QR images/);
});
