import { isDeepStrictEqual } from 'node:util';
import { createPool } from '../apps/api/src/db.ts';
import { dashboardFixture, fixtureVersion } from '../packages/fixtures/dashboard.ts';
import { financialFixtureVersion, financialSeedManifest } from '../packages/fixtures/financial.ts';

const pool = createPool();
const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(804202)');
  for (const [version, snapshot] of [
    [fixtureVersion, dashboardFixture],
    [financialFixtureVersion, { ...dashboardFixture, fixtureVersion: financialFixtureVersion }],
  ] as const) {
    const result = await client.query(
      'INSERT INTO fixture_templates(version,snapshot) VALUES($1,$2) ON CONFLICT(version) DO NOTHING RETURNING version',
      [version, snapshot],
    );
    const existing = await client.query('SELECT snapshot FROM fixture_templates WHERE version=$1', [
      version,
    ]);
    if (!isDeepStrictEqual(existing.rows[0].snapshot, snapshot))
      throw new Error(`Immutable seed changed: ${version}. Create a new fixture version.`);
    console.log(
      result.rowCount
        ? `Seeded ${version}`
        : `Already seeded ${version}; preserved existing sessions.`,
    );
  }
  await client.query(
    'INSERT INTO financial_fixture_templates(version,manifest) VALUES($1,$2) ON CONFLICT(version) DO NOTHING',
    [financialFixtureVersion, financialSeedManifest],
  );
  const previous = await client.query(
    'SELECT manifest FROM financial_fixture_templates WHERE version=$1',
    [financialFixtureVersion],
  );
  if (!isDeepStrictEqual(previous.rows[0].manifest, financialSeedManifest))
    throw new Error('Immutable financial fixture manifest changed. Bump its version.');
  await client.query('COMMIT');
  console.log('Financial seed registered; no existing journal or session was rewritten.');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
