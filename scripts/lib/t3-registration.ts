import { z } from 'zod';
import { T3Failure } from '../../apps/api/src/t3-policy.ts';
export const policyTail = 'atlaspay-policy';
export const policyArtifactVersion = '0.1.0';
const versionSchema = z.object({
  name: z.string(),
  version: z.string(),
  wasm_sha256: z.string(),
  status: z.string(),
});
export function registeredArtifact(rows: unknown, name: string, version: string, sha256: string) {
  const parsed = z.array(versionSchema).safeParse(rows);
  if (!parsed.success) throw new T3Failure('T3_INVALID_REGISTRY');
  // T3 documents latest-version routing; fail closed if a newer version is first.
  const match = parsed.data[0];
  if (
    !match ||
    match.name !== name ||
    match.version !== version ||
    match.status !== 'active' ||
    match.wasm_sha256.toLowerCase().replace(/^0x/, '') !== sha256
  )
    throw new T3Failure('T3_REGISTERED_ARTIFACT_MISMATCH');
  return match;
}
export function registrationDecision(rows: unknown, name: string, sha256: string) {
  registeredArtifact(rows, name, policyArtifactVersion, sha256);
  return 'reuse_existing' as const;
}
export function registrationResult(raw: unknown, expectedName: string) {
  const result = z
    .object({ name: z.literal(expectedName), contract_id: z.number().int().positive() })
    .safeParse(raw);
  if (!result.success) throw new T3Failure('T3_INVALID_REGISTRATION_RECEIPT');
  return result.data;
}
export function setRegisteredEnvironment(source: string, name: string, version: string) {
  if (!/^z:[a-fA-F0-9]{40}:atlaspay-policy$/.test(name) || !/^\d+\.\d+\.\d+$/.test(version))
    throw new T3Failure('T3_INVALID_REGISTRATION_CONFIG');
  let updated = source;
  for (const [key, value] of [
    ['T3_CONTRACT_ID', name],
    ['T3_CONTRACT_VERSION', version],
  ]) {
    const line = new RegExp(`^(\\s*(?:export\\s+)?${key}\\s*=).*$`, 'gm');
    if (line.test(updated))
      updated = updated.replace(line, (_match, prefix: string) => `${prefix}${value}`);
    else updated = updated.replace(/\n?$/, `\n${key}=${value}\n`);
  }
  return updated;
}
