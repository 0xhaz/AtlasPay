import { crc16 } from '../domain/thai-qr.ts';
// New, independently versioned fixtures. Existing financial manifests remain immutable.
export const qrFixtureVersion = 'qr-review-1';
export const field = (tag: string, value: string) =>
  `${tag}${value.length.toString().padStart(2, '0')}${value}`;
export function sealQr(body: string) {
  const prefix = `${body}6304`;
  return prefix + crc16(prefix);
}
export const merchantQr = sealQr(
  field('00', '01') +
    field('01', '12') +
    field(
      '30',
      field('00', 'A000000677010112') +
        field('01', '000000000000000') +
        field('02', 'ATLAS DEMO ONLY'),
    ) +
    field('53', '764') +
    field('54', '1500.00') +
    field('58', 'TH'),
);
export const personalQr = sealQr(
  field('00', '01') +
    field('01', '12') +
    field('29', field('00', 'A000000677010111') + field('02', '0000000000000')) +
    field('53', '764') +
    field('54', '1500.00') +
    field('58', 'TH'),
);
export const qrSamples = {
  merchant: merchantQr,
  personal: personalQr,
  malformed: 'https://invalid.example/do-not-open',
};
