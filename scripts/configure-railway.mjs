import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
const arg = (name) =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const project = arg('project'),
  environment = arg('environment'),
  api = arg('api'),
  worker = arg('worker');
if (!project || !environment || !api || !worker)
  throw Error(
    'Usage: node scripts/configure-railway.mjs --project=<id> --environment=<id> --api=<service-id> --worker=<service-id>',
  );
const settings = JSON.parse(
  await readFile(new URL('../infra/railway-services.json', import.meta.url), 'utf8'),
);
for (const [role, service] of [
  ['api', api],
  ['worker', worker],
]) {
  // Dockerfile selection is separate from Railway's fallback Builder enum.
  // The current native API does not accept DOCKERFILE as a Builder value.
  const input = Object.fromEntries(
    Object.entries(settings[role]).map(([path, value]) => [path.split('.').at(-1), value]),
  );
  try {
    const result = JSON.parse(
      execFileSync(
        'railway',
        [
          'api',
          'mutation($service:String!,$environment:String,$input:ServiceInstanceUpdateInput!){serviceInstanceUpdate(serviceId:$service,environmentId:$environment,input:$input)}',
          '--variables',
          '@-',
        ],
        { input: JSON.stringify({ service, environment, input }), encoding: 'utf8', stdio: 'pipe' },
      ),
    );
    if (!result.data?.serviceInstanceUpdate || result.errors) throw Error('UPDATE_FAILED');
    const verification = JSON.parse(
      execFileSync(
        'railway',
        [
          'api',
          'query($project:String!){project(id:$project){environments{edges{node{id serviceInstances{edges{node{serviceId builder dockerfilePath startCommand preDeployCommand healthcheckPath healthcheckTimeout restartPolicyType restartPolicyMaxRetries sleepApplication}}}}}}}}',
          '--variables',
          '@-',
        ],
        { input: JSON.stringify({ project }), encoding: 'utf8', stdio: 'pipe' },
      ),
    );
    const instance = verification.data?.project.environments.edges
      .find(({ node }) => node.id === environment)
      ?.node.serviceInstances.edges.find(({ node }) => node.serviceId === service)?.node;
    if (
      !instance ||
      Object.entries(input).some(
        ([key, value]) => JSON.stringify(instance[key]) !== JSON.stringify(value),
      )
    )
      throw Error('READBACK_FAILED');
    console.log(`Configured and verified AtlasPay ${role} build and runtime settings.`);
  } catch {
    console.error(
      `Railway ${role} settings were not applied. Check the selected service and supported configuration fields.`,
    );
    process.exitCode = 1;
    break;
  }
}
