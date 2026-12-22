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
  const args = [
    'environment',
    'edit',
    '--project',
    project,
    '--environment',
    environment,
    '--message',
    `Configure AtlasPay ${role}`,
    '--json',
  ];
  for (const [path, value] of Object.entries(settings[role]))
    args.push(
      '--service-config',
      service,
      path,
      typeof value === 'string' ? value : JSON.stringify(value),
    );
  try {
    execFileSync('railway', args, { stdio: 'pipe' });
    console.log(`Configured AtlasPay ${role} build and runtime settings.`);
  } catch {
    console.error(
      `Railway ${role} settings were not applied. Check the selected service and supported configuration fields.`,
    );
    process.exitCode = 1;
    break;
  }
}
