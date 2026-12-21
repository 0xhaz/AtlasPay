import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  registeredArtifact,
  registrationDecision,
  registrationResult,
  setRegisteredEnvironment,
} from '../scripts/lib/t3-registration.ts';
const name = `z:${'a'.repeat(40)}:atlaspay-policy`,
  sha = '1'.repeat(64);
const row = { name, version: '0.1.0', wasm_sha256: sha, status: 'active' };
test('registration readback requires the exact owner name, version, active state and artifact digest', () => {
  assert.equal(registeredArtifact([row], name, '0.1.0', sha).name, name);
  assert.equal(registrationDecision([row], name, sha), 'reuse_existing');
  for (const rows of [
    [],
    [{ ...row, name: 'other' }],
    [{ ...row, version: '0.1.1' }],
    [{ ...row, status: 'disabled' }],
    [{ ...row, wasm_sha256: '2'.repeat(64) }],
    [{ ...row, version: '0.1.1' }, row],
    {},
  ])
    assert.throws(() => registeredArtifact(rows, name, '0.1.0', sha));
});
test('numeric ACL IDs must come from a matching registration receipt', () => {
  assert.deepEqual(registrationResult({ name, contract_id: 17 }, name), { name, contract_id: 17 });
  for (const raw of [
    { name, contract_id: 0 },
    { name: 'other', contract_id: 17 },
    { name, contract_id: '17' },
  ])
    assert.throws(() => registrationResult(raw, name));
});
test('writing verified registration settings preserves unrelated credentials, comments and overrides', () => {
  const source =
    '# local only\nANTHROPIC_API_KEY=test-key\nT3N_API_KEY=another-test-key\nT3_CONTRACT_ID=placeholder\nT3_ENV=testnet\n';
  const expected = `# local only\nANTHROPIC_API_KEY=test-key\nT3N_API_KEY=another-test-key\nT3_CONTRACT_ID=${name}\nT3_ENV=testnet\nT3_CONTRACT_VERSION=0.1.0\n`;
  assert.equal(setRegisteredEnvironment(source, name, '0.1.0'), expected);
  assert.equal(setRegisteredEnvironment(expected, name, '0.1.0'), expected);
  assert.throws(() => setRegisteredEnvironment(source, 'foreign', '0.1.0'));
});
