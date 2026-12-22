import { createPool } from '../apps/api/src/db.ts';
import { advanceClock } from '../apps/api/src/financial-store.ts';
import { assertLocalDatabase, readDatabaseConfig } from '../apps/api/src/config.ts';

const arg = (name: string) =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const sessionId = arg('session'),
  generation = Number(arg('generation')),
  seconds = Number(arg('seconds')),
  key = arg('key');
if (
  !sessionId ||
  !key ||
  !Number.isSafeInteger(generation) ||
  generation < 1 ||
  !process.argv.includes('--confirm')
)
  throw new Error(
    'Usage: pnpm demo:advance --session=<UUID> --generation=<N> --seconds=<0..86400> --key=<stable-operation-key> --confirm',
  );
assertLocalDatabase(readDatabaseConfig().DATABASE_URL);
const pool = createPool();
try {
  const result = await advanceClock(
    pool,
    { sessionId, generation, environment: 'simulation' },
    seconds,
    key,
  );
  console.log(`Financial fixture time: ${result.logicalTime}. T3 trusted time was not changed.`);
} finally {
  await pool.end();
}
