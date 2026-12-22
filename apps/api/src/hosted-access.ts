import { createHash, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

export function matchesSecret(candidate: unknown, expected: string) {
  if (typeof candidate !== 'string' || candidate.length > 256) return false;
  return timingSafeEqual(
    createHash('sha256').update(candidate).digest(),
    createHash('sha256').update(expected).digest(),
  );
}
export function matchesAccessCode(candidate: unknown, expectedHash: string) {
  if (
    typeof candidate !== 'string' ||
    !candidate ||
    candidate.length > 128 ||
    !/^[a-f0-9]{64}$/.test(expectedHash)
  )
    return false;
  return timingSafeEqual(
    createHash('sha256').update(candidate).digest(),
    Buffer.from(expectedHash, 'hex'),
  );
}
// These limits are global and durable: session rotation, deploys and replicas
// cannot replenish the hosted entry budget. No forwarded client IP is trusted.
export async function reserveEntryBudget(client: Pool | PoolClient, period: 'minute' | 'day') {
  const limit = period === 'minute' ? 30 : 200;
  const row = await client.query(
    `INSERT INTO demo_entry_usage(period,window_start,attempts) VALUES($1,date_trunc($1,clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC',1)
     ON CONFLICT(period,window_start) DO UPDATE SET attempts=demo_entry_usage.attempts+1 WHERE demo_entry_usage.attempts<$2 RETURNING attempts`,
    [period, limit],
  );
  return row.rowCount === 1;
}
