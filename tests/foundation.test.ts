import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMoney, formatMoney } from '../packages/domain/money.ts';
import { dashboardSchema, moneySchema } from '../packages/contracts/index.ts';
import { dashboardFixture } from '../packages/fixtures/dashboard.ts';
import { assertLocalDatabase, readConfig } from '../apps/api/src/config.ts';

test('formats amounts beyond Number.MAX_SAFE_INTEGER without rounding', () => {
  assert.equal(
    formatMoney({ currency: 'USDC', minor: '9007199254740993123456', exponent: 6 }),
    'USDC 9,007,199,254,740,993.123456',
  );
  assert.equal(formatMoney({ currency: 'THB', minor: '7', exponent: 2 }), 'THB 0.07');
});
test('money additions preserve asset and scale boundaries', () => {
  assert.equal(
    addMoney(
      { currency: 'MYR', minor: '99', exponent: 2 },
      { currency: 'MYR', minor: '1', exponent: 2 },
    ).minor,
    '100',
  );
  assert.throws(() =>
    addMoney(
      { currency: 'MYR', minor: '1', exponent: 2 },
      { currency: 'THB', minor: '1', exponent: 2 },
    ),
  );
  assert.throws(() =>
    addMoney(
      { currency: 'MYR', minor: '1', exponent: 2 },
      { currency: 'MYR', minor: '1', exponent: 0 },
    ),
  );
});
test('wire schema rejects signed, fractional and noncanonical integer quantities', () => {
  for (const minor of ['-1', '1.5', '01', '1e6', '', 'NaN'])
    assert.equal(moneySchema.safeParse({ currency: 'MYR', minor, exponent: 2 }).success, false);
});
test('fixtures cannot claim live execution or connected providers', () => {
  assert.equal(dashboardSchema.safeParse(dashboardFixture).success, true);
  assert.equal(
    dashboardSchema.safeParse({ ...dashboardFixture, environment: 'live' }).success,
    false,
  );
  assert.equal(
    dashboardSchema.safeParse({
      ...dashboardFixture,
      integrations: { ...dashboardFixture.integrations, t3: 'connected' },
    }).success,
    false,
  );
});
test('database commands reject remote, wrong database and disguised URL targets', () => {
  for (const target of [
    'postgres://user@remote.example/atlaspay_demo',
    'postgres://localhost/production',
    'https://localhost/atlaspay_demo',
    'postgres://localhost@evil.example/atlaspay_demo',
  ])
    assert.throws(() => assertLocalDatabase(target));
  assert.doesNotThrow(() => assertLocalDatabase('postgres://localhost:54347/atlaspay_demo'));
});
test('startup rejects live mode and hosted origins while local pairing is unimplemented', () => {
  assert.throws(() => readConfig({ APP_MODE: 'live' }));
  assert.throws(() => readConfig({ WEB_ORIGIN: 'https://example.com' }));
  assert.equal(readConfig({}).API_PORT, 3101);
});
