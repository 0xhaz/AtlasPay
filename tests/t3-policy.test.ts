import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t3Settings, validateT3Verdict, T3Failure } from '../apps/api/src/t3-policy.ts';
const good = {
  policy_version: 'atlaspay-policy-1',
  provenance: 'SYNTHETIC_SELF_ATTESTED',
  purpose: 'travel-readiness',
  eligible: true,
  predicates: { adult: true, kyc_current: true, document_current: true, residency_supported: true },
  checked_at: 100000,
  expires_at: 100060,
};
test('T3 configuration requires an explicit testnet key and never echoes credential input', () => {
  const key = '0x' + '1'.repeat(64);
  for (const [env, code] of [
    [{}, 'T3_KEY_REQUIRED'],
    [{ T3N_API_KEY: 'private-value', T3_ENV: 'testnet' }, 'T3_KEY_FORMAT'],
    [{ T3N_API_KEY: key, T3_ENV: 'production' }, 'T3_TESTNET_REQUIRED'],
  ] as const) {
    assert.throws(
      () => t3Settings(env),
      (error: unknown) =>
        error instanceof T3Failure && error.code === code && !error.message.includes(key),
    );
  }
  assert.equal(t3Settings({ T3N_API_KEY: key, T3_ENV: 'testnet' }).environment, 'testnet');
});
test('T3 verdict validation rejects private fields, fabricated provenance, contradictory outcomes and stale evidence', () => {
  assert.deepEqual(validateT3Verdict(good, 100001), good);
  const denied = {
    ...good,
    eligible: false,
    predicates: { ...good.predicates, kyc_current: false },
  };
  assert.equal(validateT3Verdict(denied, 100001).eligible, false);
  for (const value of [
    { ...good, full_name: 'private' },
    { ...good, eligible: false },
    { ...good, provenance: 'ISSUER_VERIFIED' },
    { ...good, policy_version: 'other' },
    { ...good, expires_at: 100061 },
    { ...good, predicates: { ...good.predicates, balance: 100 } },
  ])
    assert.throws(() => validateT3Verdict(value, 100001), T3Failure);
  assert.throws(() => validateT3Verdict(good, 99990), /T3_STALE_VERDICT/);
  assert.throws(() => validateT3Verdict(good, 100060), /T3_STALE_VERDICT/);
});
