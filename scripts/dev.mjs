import { spawn } from 'node:child_process';

const children = ['dev:api', 'dev:web', 'dev:worker'].map((script) =>
  spawn('pnpm', [script], {
    stdio: 'inherit',
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
  }),
);
let closing = false;
function close(code = 0) {
  if (closing) return;
  closing = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
}
for (const child of children) {
  child.on('error', (error) => {
    console.error(error.message);
    close(1);
  });
  child.on('exit', (code) => {
    if (!closing) close(code ?? 1);
  });
}
process.once('SIGINT', () => close());
process.once('SIGTERM', () => close());
