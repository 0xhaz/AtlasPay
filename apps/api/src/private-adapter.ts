import { invoke, InvokeError, discoverWhoami, AttestedTlsError } from '@terminal3/t3n-client';
import { digest } from '../../../packages/domain/quotes.ts';
import { validateT3Verdict, T3Failure } from './t3-policy.ts';
export type PrivateVerdict = ReturnType<typeof validateT3Verdict>;
export interface PrivateAdapter {
  origin: 't3_live' | 'test_double';
  identityRef: string;
  check(signal: AbortSignal): Promise<PrivateVerdict>;
}
export function privateCheckFailure(error: unknown, signal: AbortSignal): T3Failure {
  if (signal.aborted) return new T3Failure('T3_CANCELLED');
  if (error instanceof T3Failure) return error;
  if (error instanceof AttestedTlsError) return new T3Failure('T3_TRANSPORT_UNVERIFIED');
  if (error instanceof InvokeError) {
    if (error.reason === 'insufficient_credit') return new T3Failure('T3_CREDITS_UNAVAILABLE');
    if (error.status === 403) return new T3Failure('T3_ACCESS_DENIED');
    if (error.status === 429) return new T3Failure('T3_RATE_LIMIT');
  }
  return new T3Failure('T3_UNAVAILABLE');
}
export function privateAdapter(env: NodeJS.ProcessEnv = process.env): PrivateAdapter | null {
  if (env.T3_PRIVATE_CHECKS_ENABLED !== 'true') return null;
  const owner = env.T3_OWNER_DID,
    agent = env.T3_AGENT_DID,
    key = env.T3_AGENT_API_KEY,
    contract = env.T3_CONTRACT_ID,
    version = env.T3_CONTRACT_VERSION;
  if (
    env.T3_ENV !== 'testnet' ||
    !/^did:t3n:[a-f0-9]{40}$/.test(owner ?? '') ||
    !/^did:t3n:[a-f0-9]{40}$/.test(agent ?? '') ||
    owner === agent ||
    !/^t3n_key_[a-f0-9]+\.[a-f0-9]+$/.test(key ?? '') ||
    contract !== `z:${owner?.slice(8)}:atlaspay-policy` ||
    version !== '0.1.0'
  )
    throw new T3Failure('T3_AGENT_CONFIGURATION');
  // Agent keys do not use the owner's encrypted SDK session. Require the
  // official attested TLS transport before sending that credential or trusting
  // a verdict; an unavailable attestation must not fall back to ordinary fetch.
  let verifiedTransport:
    Promise<ReturnType<typeof import('@terminal3/t3n-sdk').createAttestedTlsFetch>> | undefined;
  function transport() {
    return (verifiedTransport ??= (async () => {
      const sdk = await import('@terminal3/t3n-sdk');
      const anchor = await sdk.resolveTrustAnchor('testnet');
      if ('unsafe_trust_server' in anchor) throw new T3Failure('T3_VERIFIED_TRUST_REQUIRED');
      return sdk.createAttestedTlsFetch({ trustAnchor: anchor, timeoutMs: 10000 });
    })().catch((error) => {
      verifiedTransport = undefined;
      throw error;
    }));
  }
  return {
    origin: 't3_live',
    identityRef: digest({ owner, agent, contract, version }),
    async check(signal) {
      try {
        const guardedFetch: typeof fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : String(input));
          if (
            url.origin !== 'https://cn-api.sg.testnet.t3n.terminal3.io' ||
            !['/api/invoke', '/api/discover'].includes(url.pathname) ||
            url.search
          )
            throw new T3Failure('T3_ENDPOINT_MISMATCH');
          const signals = [signal, ...(init?.signal ? [init.signal] : [])];
          const verifiedFetch = await transport();
          if (signal.aborted) throw new T3Failure('T3_CANCELLED');
          return verifiedFetch(input instanceof Request ? input.url : String(input), {
            ...init,
            redirect: 'error',
            signal: AbortSignal.any(signals),
          });
        };
        const options = {
          baseUrl: 'https://cn-api.sg.testnet.t3n.terminal3.io',
          apiKey: key!,
          timeoutMs: 15000,
          fetch: guardedFetch,
        };
        const identity = await discoverWhoami(options);
        if (identity.did !== agent) throw new T3Failure('T3_AGENT_IDENTITY_MISMATCH');
        const raw = await invoke({
          ...options,
          request: {
            contract_id: contract!,
            contract_version: version!,
            function_name: 'check',
            pii_did: owner!,
            input: { purpose: 'travel-readiness', policy_version: 'atlaspay-policy-1' },
          },
        });
        return validateT3Verdict(raw, Math.floor(Date.now() / 1000));
      } catch (e) {
        throw privateCheckFailure(e, signal);
      }
    },
  };
}
