import pg from 'pg';
import { readConfig } from './config.ts';

export function createPool() {
  const pool = new pg.Pool({
    connectionString: readConfig().DATABASE_URL,
    max: 5,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
  });
  pool.on('error', () => {
    console.error('Local database connection interrupted. New requests will reconnect.');
  });
  return pool;
}
