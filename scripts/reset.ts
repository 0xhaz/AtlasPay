import { createPool } from '../apps/api/src/db.ts';
import { resetSession } from '../apps/api/src/financial-store.ts';
import { assertLocalDatabase, readDatabaseConfig } from '../apps/api/src/config.ts';

const id = process.argv.find((arg) => arg.startsWith('--session='))?.slice(10);
const generation = Number(process.argv.find((arg) => arg.startsWith('--generation='))?.slice(13));
if (
  !id ||
  !/^[a-f0-9-]{36}$/.test(id) ||
  !Number.isSafeInteger(generation) ||
  generation < 1 ||
  !process.argv.includes('--confirm')
)
  throw new Error(
    'Usage: pnpm demo:reset --session=<UUID> --generation=<current> --confirm. No global reset.',
  );
assertLocalDatabase(readDatabaseConfig().DATABASE_URL);
const pool = createPool();
try {
  const result = await resetSession(pool, id, generation);
  console.log(
    `Reset only this session to generation ${result.generation}. Refresh the browser. Previous journal retained; old-generation writes blocked.`,
  );
} finally {
  await pool.end();
}
