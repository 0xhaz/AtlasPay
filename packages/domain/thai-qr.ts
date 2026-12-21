/** Deliberately narrow ASCII domestic Thai bill-payment subset. See docs/qr-parser.md. */
export const parserVersion = 'thai-bill-ascii-1' as const;
export const maxQrLength = 1024;
export function crc16(text: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
function fields(raw: string): Map<string, string> {
  const result = new Map<string, string>();
  for (let offset = 0; offset < raw.length;) {
    const header = raw.slice(offset, offset + 4);
    if (!/^\d{4}$/.test(header)) throw new Error('MALFORMED_TLV');
    const tag = header.slice(0, 2),
      length = Number(header.slice(2));
    offset += 4;
    if (!length || offset + length > raw.length || result.has(tag))
      throw new Error('AMBIGUOUS_TLV');
    result.set(tag, raw.slice(offset, offset + length));
    offset += length;
  }
  return result;
}
export type QrFacts = {
  status: 'VALID' | 'INVALID' | 'UNSUPPORTED';
  accountType: 'merchant' | 'personal' | 'unknown';
  reason: string;
  billerId: string | null;
  reference: string | null;
  amountMinor: string | null;
};
const blocked = (
  status: QrFacts['status'],
  reason: string,
  accountType: QrFacts['accountType'] = 'unknown',
): QrFacts => ({ status, reason, accountType, billerId: null, reference: null, amountMinor: null });
export function parseThaiQr(raw: string): QrFacts {
  if (!raw.length || raw.length > maxQrLength || !/^[\x20-\x7e]+$/.test(raw))
    return blocked('INVALID', 'BOUNDED_ASCII_REQUIRED');
  try {
    const root = fields(raw);
    if (
      !raw.startsWith('000201') ||
      !/6304[0-9A-F]{4}$/.test(raw) ||
      [...root.keys()].at(-1) !== '63' ||
      crc16(raw.slice(0, -4)) !== root.get('63')
    )
      return blocked('INVALID', 'FORMAT_OR_CHECKSUM');
    const accountTags = [...root.keys()].filter((tag) => Number(tag) >= 2 && Number(tag) <= 51);
    if (accountTags.length !== 1) return blocked('UNSUPPORTED', 'AMBIGUOUS_ACCOUNT');
    if (accountTags[0] === '29') {
      const proxy = fields(root.get('29')!);
      // A phone/national-ID proxy is not evidence of registered merchant eligibility.
      if (
        proxy.get('00') === 'A000000677010111' &&
        proxy.size === 2 &&
        ((proxy.has('01') && /^\d{13}$/.test(proxy.get('01')!)) ||
          (proxy.has('02') && /^\d{13}$/.test(proxy.get('02')!)))
      )
        return blocked('UNSUPPORTED', 'PERSONAL_PROXY_NOT_SUPPORTED', 'personal');
      return blocked('UNSUPPORTED', 'TRANSFER_VARIANT_NOT_SUPPORTED');
    }
    if (accountTags[0] !== '30') return blocked('UNSUPPORTED', 'SCHEME_NOT_SUPPORTED');
    const allowed = new Set(['00', '01', '30', '52', '53', '54', '58', '59', '60', '63']);
    if ([...root.keys()].some((tag) => !allowed.has(tag)))
      return blocked('UNSUPPORTED', 'EXTRA_FIELDS_NOT_SUPPORTED');
    const merchant = fields(root.get('30')!);
    if (merchant.get('00') !== 'A000000677010112')
      return blocked('UNSUPPORTED', 'AID_NOT_SUPPORTED');
    if (
      [...merchant.keys()].some((tag) => !['00', '01', '02', '03'].includes(tag)) ||
      !/^\d{15}$/.test(merchant.get('01') ?? '') ||
      !/^[A-Za-z0-9 -]{1,20}$/.test(merchant.get('02') ?? '') ||
      (merchant.has('03') && !/^[A-Za-z0-9 -]{1,20}$/.test(merchant.get('03')!))
    )
      return blocked('INVALID', 'BILLER_OR_REFERENCE');
    if (root.get('53') !== '764' || root.get('58') !== 'TH' || root.get('01') !== '12')
      return blocked('UNSUPPORTED', 'DYNAMIC_DOMESTIC_THB_REQUIRED');
    if (
      (root.has('52') && !/^\d{4}$/.test(root.get('52')!)) ||
      (root.has('59') && root.get('59')!.length > 25) ||
      (root.has('60') && root.get('60')!.length > 15)
    )
      return blocked('INVALID', 'METADATA_LENGTH_OR_FORMAT');
    const amount = root.get('54') ?? '';
    if (!/^(0|[1-9]\d{0,8})\.\d{2}$/.test(amount) || BigInt(amount.replace('.', '')) <= 0n)
      return blocked('INVALID', 'POSITIVE_FIXED_AMOUNT_REQUIRED');
    return {
      status: 'VALID',
      accountType: 'merchant',
      reason: 'DOMESTIC_BILL_FORMAT_ONLY',
      billerId: merchant.get('01')!,
      reference: merchant.get('02')!,
      amountMinor: BigInt(amount.replace('.', '')).toString(),
    };
  } catch {
    return blocked('INVALID', 'MALFORMED_OR_DUPLICATE_TLV');
  }
}
