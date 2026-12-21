import { setTimeout } from 'node:timers/promises';
import { createPool } from '../../api/src/db.ts';
import { processSimulatorBatch } from './processor.ts';
const pool = createPool();
let stopping = false;
process.once('SIGINT', () => {
  stopping = true;
});
process.once('SIGTERM', () => {
  stopping = true;
});
try {
  if (process.argv.includes('--once')) {
    let applied = 0;
    for (let batch = 0; batch < 10; batch++) {
      const count = await processSimulatorBatch(pool);
      applied += count;
      if (!count) break;
    }
    console.log(JSON.stringify({ worker: 'atlaspay_simulator', applied, externalDispatch: false }));
  } else {
    console.log(
      'AtlasPay local simulator worker ready. Fixture events only; no external dispatch.',
    );
    while (!stopping) {
      try {
        await processSimulatorBatch(pool);
      } catch {
        console.error('Simulator transaction rolled back; pending events will retry.');
      }
      if (!stopping) await setTimeout(500);
    }
  }
} finally {
  await pool.end();
}
