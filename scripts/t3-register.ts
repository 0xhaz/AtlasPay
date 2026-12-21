import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import { TenantClient, tenantDidHex } from '@terminal3/t3n-sdk';
import { connectT3, t3Settings, t3SdkVersion, T3Failure } from '../apps/api/src/t3-policy.ts';
import {
  policyTail,
  policyArtifactVersion,
  registeredArtifact,
  registrationDecision,
  registrationResult,
  setRegisteredEnvironment,
} from './lib/t3-registration.ts';

// Operator-only registration of one exact version. Never invoked by the app/model.
let stage = 'local_validation',
  registrationAttempted = false,
  registrationAcknowledged = false;
const receiptURL = new URL('../.local/t3-registration-evidence.json', import.meta.url);
const pendingURL = new URL('../.local/t3-registration-pending.json', import.meta.url);
const envURL = new URL('../.env', import.meta.url),
  temporaryEnvURL = new URL('../.env.registration.tmp', import.meta.url);
const deadline = setTimeout(() => {
  console.error(
    JSON.stringify({
      status: 'unavailable',
      code: 'T3_REGISTRATION_TIMEOUT',
      stage,
      registrationAttempted,
      registrationAcknowledged,
      verifyRegistryBeforeRetry: registrationAttempted,
    }),
  );
  process.exit(1);
}, 90000);
try {
  const verifyOnly = process.argv.includes('--verify');
  if (!verifyOnly && !process.argv.includes('--confirm'))
    throw new T3Failure('T3_REGISTRATION_CONFIRM_REQUIRED');
  const settings = t3Settings();
  const artifact = await readFile(
    new URL(
      '../contracts/t3-policy/target/wasm32-wasip2/release/atlaspay_t3_policy.wasm',
      import.meta.url,
    ),
  );
  const sha256 = createHash('sha256').update(artifact).digest('hex');
  const cargo = await readFile(
    new URL('../contracts/t3-policy/Cargo.toml', import.meta.url),
    'utf8',
  );
  if (!cargo.includes(`version = "${policyArtifactVersion}"`))
    throw new T3Failure('T3_ARTIFACT_VERSION_MISMATCH');
  const artifactPath = fileURLToPath(
    new URL(
      '../contracts/t3-policy/target/wasm32-wasip2/release/atlaspay_t3_policy.wasm',
      import.meta.url,
    ),
  );
  let componentChecked = false;
  for (const executable of [
    'wasm-tools',
    fileURLToPath(new URL('../.local/tools/bin/wasm-tools', import.meta.url)),
  ]) {
    try {
      execFileSync(executable, ['validate', artifactPath], { stdio: 'pipe', timeout: 10000 });
      const wit = execFileSync(executable, ['component', 'wit', artifactPath], {
        encoding: 'utf8',
        timeout: 10000,
        maxBuffer: 2 * 1024 * 1024,
      });
      const imports = Array.from(wit.matchAll(/^ {2}import ([^;]+);/gm), (m) => m[1]);
      if (
        imports.some((v) => v.includes('http') || v.includes('sockets')) ||
        !wit.includes('export z:atlaspay-policy/contracts@0.1.0;')
      )
        throw new T3Failure('T3_ARTIFACT_INTERFACE_MISMATCH');
      componentChecked = true;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error instanceof T3Failure ? error : new T3Failure('T3_INVALID_ARTIFACT');
    }
  }
  if (!componentChecked) throw new T3Failure('T3_WASM_TOOLS_REQUIRED');
  stage = 'authenticate';
  const connection = await connectT3(settings);
  const tenant = new TenantClient({
    environment: 'testnet',
    baseUrl: connection.nodeUrl,
    t3n: connection.client,
    tenantDid: connection.authenticatedDid,
  });
  const expectedName = `z:${tenantDidHex(connection.authenticatedDid)}:${policyTail}`;
  stage = 'tenant';
  const me = (await tenant.tenant.me()) as { status?: string; tenant?: string };
  if (
    me.status !== 'active' ||
    !me.tenant ||
    tenantDidHex(me.tenant) !== tenantDidHex(connection.authenticatedDid)
  )
    throw new T3Failure('T3_ACTIVE_OWNED_TENANT_REQUIRED');
  stage = 'registry_before';
  const names = await tenant.contracts.list();
  let numericContractId: number | null = null,
    reused = false;
  if (names.includes(expectedName)) {
    registrationDecision(await tenant.contracts.versions(policyTail), expectedName, sha256);
    reused = true;
    // Only reuse a numeric ACL ID actually received previously; never derive one.
    for (const previousURL of [receiptURL, pendingURL]) {
      try {
        const previous = JSON.parse(await readFile(previousURL, 'utf8'));
        if (
          previous.contractName === expectedName &&
          previous.version === policyArtifactVersion &&
          previous.sha256 === sha256 &&
          Number.isInteger(previous.numericContractId) &&
          previous.numericContractId > 0
        ) {
          numericContractId = previous.numericContractId;
          break;
        }
      } catch {
        /* A failed call can leave a pending acknowledged receipt to recover. */
      }
    }
  } else {
    if (verifyOnly) throw new T3Failure('T3_REGISTRATION_REQUIRED');
    await mkdir(new URL('../.local/', import.meta.url), { recursive: true });
    const intent = {
      startedAt: new Date().toISOString(),
      environment: 'testnet',
      contractName: expectedName,
      version: policyArtifactVersion,
      sha256,
    };
    await writeFile(pendingURL, JSON.stringify(intent, null, 2) + '\n');
    stage = 'register';
    registrationAttempted = true;
    const result = registrationResult(
      await tenant.contracts.register({
        tail: policyTail,
        version: policyArtifactVersion,
        wasm: artifact,
      }),
      expectedName,
    );
    registrationAcknowledged = true;
    numericContractId = result.contract_id;
    // Persist the numeric ID immediately, even if post-registration readback fails.
    await writeFile(
      pendingURL,
      JSON.stringify(
        {
          ...intent,
          acknowledgedAt: new Date().toISOString(),
          registrationAcknowledged: true,
          numericContractId,
        },
        null,
        2,
      ) + '\n',
    );
  }
  stage = 'registry_after';
  const registry = registeredArtifact(
    await tenant.contracts.versions(policyTail),
    expectedName,
    policyArtifactVersion,
    sha256,
  );
  const receipt = {
    verifiedAt: new Date().toISOString(),
    environment: 'testnet',
    nodeUrl: connection.nodeUrl,
    sdkVersion: t3SdkVersion,
    trustVerified: true,
    authenticatedDid: connection.authenticatedDid,
    contractName: registry.name,
    numericContractId,
    version: registry.version,
    sha256,
    status: registry.status,
    reused,
    registryVerified: true,
    privateCheckVerified: false,
    financialAuthority: false,
  };
  await writeFile(receiptURL, JSON.stringify(receipt, null, 2) + '\n');
  stage = 'local_configuration';
  const original = await readFile(envURL, 'utf8');
  const updated = setRegisteredEnvironment(original, registry.name, registry.version);
  if (updated !== original) {
    await writeFile(temporaryEnvURL, updated, { mode: 0o600 });
    await rename(temporaryEnvURL, envURL);
  }
  await unlink(pendingURL).catch(() => undefined);
  console.log(
    JSON.stringify(
      {
        status: 'registered_and_verified',
        environment: 'testnet',
        contractName: registry.name,
        version: registry.version,
        numericContractId,
        sha256,
        reused,
        environmentUpdated: updated !== original,
        privateChecksEnabled: false,
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      status: 'unavailable',
      code: error instanceof T3Failure ? error.code : 'T3_REGISTRATION_FAILED',
      stage,
      registrationAttempted,
      registrationAcknowledged,
      verifyRegistryBeforeRetry: registrationAttempted,
    }),
  );
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  await unlink(temporaryEnvURL).catch(() => undefined);
}
