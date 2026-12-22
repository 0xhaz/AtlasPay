import { buildApp } from './app.ts';
import { readConfig } from './config.ts';
import { createPool } from './db.ts';

const config = readConfig();
const app = await buildApp(createPool());
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    void app.close();
  });
try {
  await app.listen({ host: config.hosted ? '0.0.0.0' : '127.0.0.1', port: config.API_PORT });
} catch (error) {
  app.log.error(error);
  await app.close();
  process.exitCode = 1;
}
