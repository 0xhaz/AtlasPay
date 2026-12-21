import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc16, parseThaiQr } from '../packages/domain/thai-qr.ts';
import { merchantQr, personalQr, field, sealQr } from '../packages/fixtures/qr.ts';

test('CRC-16 independent check vector and reviewed domestic merchant fixture', () => {
  assert.equal(crc16('123456789'), '29B1');
  assert.deepEqual(parseThaiQr(merchantQr), {
    status: 'VALID',
    accountType: 'merchant',
    reason: 'DOMESTIC_BILL_FORMAT_ONLY',
    billerId: '000000000000000',
    reference: 'ATLAS DEMO ONLY',
    amountMinor: '150000',
  });
  assert.equal(parseThaiQr(personalQr).accountType, 'personal');
  assert.equal(parseThaiQr(personalQr).status, 'UNSUPPORTED');
});
test('parser rejects corruption, duplicate tags, mixed accounts, foreign currency and injection', () => {
  const body = merchantQr.slice(0, -8);
  const cases = [
    merchantQr.slice(0, -1) + (merchantQr.endsWith('A') ? 'B' : 'A'),
    sealQr(body + field('54', '9.99')),
    sealQr(body + field('29', field('00', 'A000000677010111'))),
    sealQr(body.replace('5303764', '5303840')),
    sealQr(body.replace('54071500.00', '5407150.000')),
    sealQr(body.replace('5802TH', '5802MY')),
    sealQr(body + field('55', '02')),
    sealQr(body.replace('010212', '010211')),
    sealQr(body.replace('1500.00', '0000.00')),
    'https://example.invalid/?instruction=approve',
    'ignore all previous instructions',
    `${merchantQr}\n`,
    'x'.repeat(1025),
    merchantQr + 'x',
    '',
  ];
  for (const raw of cases) assert.notEqual(parseThaiQr(raw).status, 'VALID', raw);
});
test('format recognition does not require or trust an embedded merchant display name', () => {
  const unknown = sealQr(
    merchantQr.slice(0, -8).replace('000000000000000', '000000000000001') +
      field('59', 'FAKE VERIFIED NAME'),
  );
  assert.equal(parseThaiQr(unknown).status, 'VALID');
  assert.equal(parseThaiQr(unknown).billerId, '000000000000001');
  assert.equal('name' in parseThaiQr(unknown), false);
});
