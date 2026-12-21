import { z } from 'zod';
import type { T3nClient } from '@terminal3/t3n-sdk';

export const t3SdkVersion = '5.49.0';
export class T3Failure extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}
const didSchema = z.string().regex(/^did:t3n:[a-fA-F0-9]{40}$/);
const contractSchema = z.string().regex(/^z:[a-fA-F0-9]{40}:atlaspay-policy$/);
const versionSchema = z.string().regex(/^\d+\.\d+\.\d+$/);
export function t3Settings(env: NodeJS.ProcessEnv = process.env) {
  // Validate privately: Zod's input diagnostics must never include a real key.
  if (!env.T3N_API_KEY) throw new T3Failure('T3_KEY_REQUIRED');
  if (!/^0x[0-9a-fA-F]{64}$/.test(env.T3N_API_KEY)) throw new T3Failure('T3_KEY_FORMAT');
  if (env.T3_ENV !== 'testnet') throw new T3Failure('T3_TESTNET_REQUIRED');
  return {
    apiKey: env.T3N_API_KEY,
    environment: 'testnet' as const,
    contractId: env.T3_CONTRACT_ID || undefined,
    contractVersion: env.T3_CONTRACT_VERSION || undefined,
  };
}
const factsSchema = z
  .object({
    adult: z.boolean(),
    kyc_current: z.boolean(),
    document_current: z.boolean(),
    residency_supported: z.boolean(),
  })
  .strict();
export const t3VerdictSchema = z
  .object({
    policy_version: z.literal('atlaspay-policy-1'),
    provenance: z.literal('SYNTHETIC_SELF_ATTESTED'),
    purpose: z.literal('travel-readiness'),
    eligible: z.boolean(),
    predicates: factsSchema,
    checked_at: z.number().int().positive(),
    expires_at: z.number().int().positive(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.eligible !== Object.values(v.predicates).every(Boolean))
      ctx.addIssue({ code: 'custom', message: 'Predicate result mismatch' });
    if (v.expires_at <= v.checked_at || v.expires_at > v.checked_at + 60)
      ctx.addIssue({ code: 'custom', message: 'Invalid evidence window' });
  });
export function validateT3Verdict(raw: unknown, nowSeconds: number) {
  const result = t3VerdictSchema.safeParse(raw);
  if (!result.success) throw new T3Failure('T3_INVALID_VERDICT');
  if (
    result.data.checked_at > nowSeconds + 5 ||
    result.data.checked_at < nowSeconds - 60 ||
    result.data.expires_at <= nowSeconds
  )
    throw new T3Failure('T3_STALE_VERDICT');
  return result.data;
}
const quietLogger = { debug() {}, info() {}, warn() {}, error() {} };
export async function connectT3(settings = t3Settings()) {
  const sdk = await import('@terminal3/t3n-sdk');
  sdk.setEnvironment('testnet'); // Clears SDK URL overrides; no arbitrary endpoint is accepted.
  const nodeUrl = sdk.getNodeUrl();
  if (nodeUrl !== 'https://cn-api.sg.testnet.t3n.terminal3.io')
    throw new T3Failure('T3_ENDPOINT_MISMATCH');
  const trustAnchor = await sdk.resolveTrustAnchor('testnet');
  if ('unsafe_trust_server' in trustAnchor) throw new T3Failure('T3_VERIFIED_TRUST_REQUIRED');
  const client = new sdk.T3nClient({
    baseUrl: nodeUrl,
    wasmComponent: await sdk.loadWasmComponent(),
    trustAnchor,
    timeout: 15000,
    logger: quietLogger,
    handlers: {
      EthSign: sdk.metamask_sign(sdk.eth_get_address(settings.apiKey), undefined, settings.apiKey),
    },
  });
  await client.handshake();
  const authenticated = await client.authenticate(
    sdk.createEthAuthInput(sdk.eth_get_address(settings.apiKey)),
  );
  const identity = didSchema.safeParse(authenticated.value);
  if (!identity.success) throw new T3Failure('T3_INVALID_IDENTITY');
  return { client, authenticatedDid: identity.data, nodeUrl, environment: 'testnet' as const };
}
export async function verifiedT3Reader(
  connection: Awaited<ReturnType<typeof connectT3>>,
  settings: ReturnType<typeof t3Settings>,
  artifactSha256: string,
) {
  const contractId = contractSchema.safeParse(settings.contractId),
    version = versionSchema.safeParse(settings.contractVersion);
  if (!contractId.success || !version.success) throw new T3Failure('T3_REGISTRATION_REQUIRED');
  const sdk = await import('@terminal3/t3n-sdk');
  if (contractId.data !== `z:${sdk.tenantDidHex(connection.authenticatedDid)}:atlaspay-policy`)
    throw new T3Failure('T3_CONTRACT_OWNER_MISMATCH');
  if (!/^[a-f0-9]{64}$/.test(artifactSha256)) throw new T3Failure('T3_ARTIFACT_HASH_REQUIRED');
  const tenant = new sdk.TenantClient({
    environment: 'testnet',
    baseUrl: connection.nodeUrl,
    t3n: connection.client,
    tenantDid: connection.authenticatedDid,
  });
  const registry = await tenant.contracts.versions('atlaspay-policy');
  const current = registry[0];
  if (
    !current ||
    current.name !== contractId.data ||
    current.version !== version.data ||
    current.status !== 'active' ||
    current.wasm_sha256.toLowerCase().replace(/^0x/, '') !== artifactSha256
  )
    throw new T3Failure('T3_REGISTERED_ARTIFACT_MISMATCH');
  // The public surface offers a single fixed check. No store, grant or execution method.
  return {
    async checkReadiness() {
      const verdict = await connection.client.executeAndDecode({
        contract_id: contractId.data,
        contract_version: version.data,
        function_name: 'check',
        input: { purpose: 'travel-readiness', policy_version: 'atlaspay-policy-1' },
      });
      return validateT3Verdict(verdict, Math.floor(Date.now() / 1000));
    },
  };
}
export type T3PolicySession = Pick<T3nClient, 'executeAndDecode'>;
