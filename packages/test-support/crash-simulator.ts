// Test subprocess only: demonstrate PostgreSQL rollback after an actual process death.
import { createPool } from '../../apps/api/src/db.ts';
import { withGeneration } from '../../apps/api/src/financial-store.ts';
import { scopeSchema } from '../contracts/core.ts';
import { applySimulatorEvent } from '../../apps/worker/src/processor.ts';
const scope = scopeSchema.parse({
  sessionId: process.argv[2],
  generation: Number(process.argv[3]),
  environment: 'simulation',
});
const eventId = process.argv[4];
if (!eventId || !/^[a-zA-Z0-9:_-]{1,120}$/.test(eventId)) throw new Error('Test event required');
const pool = createPool();
await withGeneration(pool, scope, async (context) => {
  if (!(await applySimulatorEvent(context, eventId))) throw new Error('Test event was not applied');
  process.kill(process.pid, 'SIGKILL');
  throw new Error('Process did not terminate');
});
