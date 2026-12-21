import { spawnSync } from 'node:child_process';

let failed = false;
for (const [name, command, args] of [
  ['Node', 'node', ['--version']],
  ['pnpm', 'pnpm', ['--version']],
  ['Docker', 'docker', ['info', '--format', '{{.ServerVersion}}']],
  ['Compose', 'docker', ['compose', 'version', '--short']],
  ['Rust', 'rustc', ['--version']],
  ['WASI', 'rustup', ['target', 'list', '--installed']],
]) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 10000 });
  const output = result.stdout?.trim();
  const okay =
    result.status === 0 &&
    (name !== 'WASI' || output.includes('wasm32-wasip2')) &&
    (name !== 'Node' || /^v24\./.test(output));
  console.log(`${okay ? 'OK' : 'CHECK'} ${name}: ${output || 'not available in this session'}`);
  if (!okay && !['WASI', 'Rust'].includes(name)) failed = true;
}
console.log(
  'AI: backend key/model configuration required for live verification; use pnpm demo:ai:smoke. T3 remains unconfigured. No credential values displayed.',
);
process.exitCode = failed ? 1 : 0;
