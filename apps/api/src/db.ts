import pg from 'pg';
import { readDatabaseConfig } from './config.ts';

export function createPool() {
  const pool = new pg.Pool({
    connectionString: readDatabaseConfig().DATABASE_URL,
    max: 5,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
  });
  pool.on('error', () => {
    console.error('Local database connection interrupted. New requests will reconnect.');
  });
  return pool;
}
