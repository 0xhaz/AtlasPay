import { test } from 'node:test';
import assert from 'node:assert/strict';
import { privateAdapter, privateCheckFailure } from '../apps/api/src/private-adapter.ts';
import { AttestedTlsError, InvokeError } from '@terminal3/t3n-client';
import { T3Failure } from '../apps/api/src/t3-policy.ts';
import {
  privateCheckRequestSchema,
  privateCheckSchema,
  privacyStateSchema,
} from '../packages/contracts/privacy.ts';
import { createPrivacyClient } from '../apps/web/lib/privacy-client.ts';
import { contractExamples } from '../packages/fixtures/contract-examples.ts';
import { workspaceSchema } from '../packages/contracts/workspace.ts';

test('private-check consent is closed and callers cannot select subjects, endpoints or grants', () => {
  const input = { generation: 1, key: 'private_once', acknowledgeSynthetic: true };
  assert.ok(privateCheckRequestSchema.safeParse(input).success);
  for (const change of [
    { acknowledgeSynthetic: false },
    { pii_did: 'foreign' },
    { function_name: 'store' },
    { endpoint: 'https://other.example' },
    { grants: ['*'] },
  ])
    assert.equal(privateCheckRequestSchema.safeParse({ ...input, ...change }).success, false);
  assert.equal(privateAdapter({}), null);
  assert.throws(
    () => privateAdapter({ T3_PRIVATE_CHECKS_ENABLED: 'true', T3_AGENT_API_KEY: 'secret-canary' }),
    /T3_AGENT_CONFIGURATION/,
  );
});
test('unverified transport remains distinct from policy access, credits and cancellation without exposing SDK diagnostics', () => {
  class UnavailableAttestation extends AttestedTlsError {
    readonly reason = 'attestation_unavailable' as const;
    constructor() {
      super('private-credential-canary', 'https://test.invalid');
    }
  }
  const signal = new AbortController().signal;
  for (const [error, code] of [
    [new UnavailableAttestation(), 'T3_TRANSPORT_UNVERIFIED'],
    [
      new InvokeError('private-credential-canary', 403, 'insufficient_credit'),
      'T3_CREDITS_UNAVAILABLE',
    ],
    [new InvokeError('private-credential-canary', 403, 'not_authorised'), 'T3_ACCESS_DENIED'],
    [new InvokeError('private-credential-canary', 429), 'T3_RATE_LIMIT'],
    [new Error('private-credential-canary'), 'T3_UNAVAILABLE'],
  ] as const) {
    const result = privateCheckFailure(error, signal);
    assert.equal(result.code, code);
    assert.doesNotMatch(result.message, /private-credential-canary|test.invalid/);
  }
  const abort = new AbortController();
  abort.abort();
  assert.equal(
    privateCheckFailure(new UnavailableAttestation(), abort.signal).code,
    'T3_CANCELLED',
  );
  const fixed = new T3Failure('T3_AGENT_IDENTITY_MISMATCH');
  assert.equal(privateCheckFailure(fixed, signal), fixed);
});
test('private result schemas reject contradictory, partial, unbound and mislabeled evidence', () => {
  const base = privateCheckSchema.parse(contractExamples.PrivateCheck);
  const now = '2026-12-21T10:00:00.000Z',
    until = '2026-12-21T10:01:00.000Z';
  const result = {
    ...base,
    status: 'ALLOW',
    origin: 'test_double',
    completedAt: now,
    checkedAt: now,
    expiresAt: until,
    errorCode: null,
    predicates: { adult: true, kycCurrent: true, documentCurrent: true, residencySupported: true },
    evidence: {
      id: 'e_private',
      kind: 'test_fixture',
      origin: 'simulation',
      reference: base.id,
      observedAt: now,
      expiresAt: until,
      fixtureVersion: 'private-test-1',
    },
  };
  assert.ok(privateCheckSchema.safeParse(result).success);
  for (const change of [
    { status: 'DENY' },
    { origin: 't3_live' },
    { predicates: null },
    { errorCode: 'ERROR' },
    { expiresAt: '2026-12-21T10:02:00.000Z' },
    { evidence: { ...result.evidence, reference: 'foreign' } },
    { raw_profile: { name: 'private' } },
  ])
    assert.equal(privateCheckSchema.safeParse({ ...result, ...change }).success, false);
  assert.equal(privateCheckSchema.safeParse({ ...base, checkedAt: now }).success, false);
  assert.equal(
    privacyStateSchema.safeParse({
      ...contractExamples.PrivacyState,
      latest: { ...base, generation: 2 },
    }).success,
    false,
  );
});
test('privacy transport sends only explicit scoped consent and never retries a lost mutation', async () => {
  const w = workspaceSchema.parse(contractExamples.Workspace),
    signal = new AbortController().signal;
  const calls: { url: string; init: RequestInit }[] = [];
  const client = createPrivacyClient((async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Response.json(
      init.method === 'POST' ? contractExamples.PrivateCheck : contractExamples.PrivacyState,
    );
  }) as typeof fetch);
  await client.load(w, signal);
  await client.check(w, signal, 'explicit_key');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.body, undefined);
  assert.equal(calls[1].url, '/api/v1/privacy/check');
  assert.deepEqual(JSON.parse(calls[1].init.body as string), {
    generation: w.generation,
    key: 'explicit_key',
    acknowledgeSynthetic: true,
  });
  assert.equal(
    (calls[1].init.headers as Record<string, string>)['X-CSRF-Token'],
    w.session.csrfToken,
  );
  let count = 0;
  const lost = createPrivacyClient((async () => {
    count++;
    throw new TypeError('lost');
  }) as typeof fetch);
  await assert.rejects(lost.check(w, signal, 'key'), /no request is automatically retried/);
  assert.equal(count, 1);
  const wrong = createPrivacyClient((async () =>
    Response.json({
      ...contractExamples.PrivacyState,
      generation: w.generation + 1,
    })) as typeof fetch);
  await assert.rejects(wrong.load(w, signal), /scope mismatch/);
});
