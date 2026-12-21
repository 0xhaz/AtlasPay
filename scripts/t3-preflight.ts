import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import {
  connectT3,
  t3Settings,
  t3SdkVersion,
  T3Failure,
  verifiedT3Reader,
} from '../apps/api/src/t3-policy.ts';
let networkStarted = false;
const deadline = setTimeout(() => {
  console.error(
    JSON.stringify({ status: 'unavailable', code: 'T3_PREFLIGHT_TIMEOUT', networkStarted }),
  );
  process.exit(1);
}, 60000);
try {
  const settings = t3Settings();
  networkStarted = true;
  const connection = await connectT3(settings);
  let verdict: unknown = null,
    artifactSha256: string | null = null;
  if (process.argv.includes('--check')) {
    const artifact = await readFile(
      new URL(
        '../contracts/t3-policy/target/wasm32-wasip2/release/atlaspay_t3_policy.wasm',
        import.meta.url,
      ),
    );
    artifactSha256 = createHash('sha256').update(artifact).digest('hex');
    const reader = await verifiedT3Reader(connection, settings, artifactSha256);
    verdict = await reader.checkReadiness();
  }
  const evidence = {
    verifiedAt: new Date().toISOString(),
    environment: connection.environment,
    nodeUrl: connection.nodeUrl,
    sdkVersion: t3SdkVersion,
    authenticated: true,
    trustVerified: true,
    authenticatedDid: connection.authenticatedDid,
    contractVerified: Boolean(verdict),
    contractId: verdict ? settings.contractId : null,
    contractVersion: verdict ? settings.contractVersion : null,
    artifactSha256,
    verdict,
    financialAuthority: false,
  };
  await mkdir(new URL('../.local/', import.meta.url), { recursive: true });
  await writeFile(
    new URL('../.local/t3-preflight-evidence.json', import.meta.url),
    JSON.stringify(evidence, null, 2) + '\n',
  );
  console.log(
    JSON.stringify({
      status: 'verified',
      environment: 'testnet',
      sdkVersion: t3SdkVersion,
      authenticated: true,
      contractVerified: Boolean(verdict),
      financialAuthority: false,
    }),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      status: 'unavailable',
      code: error instanceof T3Failure ? error.code : 'T3_REQUEST_FAILED',
      networkStarted,
    }),
  );
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
}
