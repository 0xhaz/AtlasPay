import { quantitySchema, type AssetId, type Quantity } from '../contracts/core.ts';
import type { Money } from '../contracts/index.ts';

export const assetRegistry = {
  'fixture:usdc': { kind: 'token', code: 'USDC', decimals: 6 },
  'fiat:MYR': { kind: 'fiat', code: 'MYR', decimals: 2 },
  'fiat:THB': { kind: 'fiat', code: 'THB', decimals: 2 },
} as const;
export function assetOf(value: Quantity): AssetId {
  return 'atomic' in value ? value.assetId : `fiat:${value.currency}`;
}
export function unitsOf(value: Quantity): bigint {
  quantitySchema.parse(value);
  return BigInt('atomic' in value ? value.atomic : value.minor);
}
export function quantity(asset: AssetId, units: bigint | string): Quantity {
  return quantitySchema.parse(
    asset === 'fixture:usdc'
      ? { assetId: asset, atomic: units.toString(), decimals: 6 }
      : { currency: asset === 'fiat:MYR' ? 'MYR' : 'THB', minor: units.toString(), exponent: 2 },
  );
}
export function addQuantities(a: Quantity, b: Quantity): Quantity {
  if (assetOf(a) !== assetOf(b)) throw new Error('ASSET_MISMATCH');
  return quantity(assetOf(a), unitsOf(a) + unitsOf(b));
}
export function divideRounded(
  numerator: bigint,
  denominator: bigint,
  rounding: 'down' | 'up' | 'half-up',
): bigint {
  if (numerator < 0n || denominator <= 0n) throw new Error('INVALID_RATIO');
  const quotient = numerator / denominator,
    remainder = numerator % denominator;
  return (
    quotient +
    ((rounding === 'up' && remainder > 0n) ||
    (rounding === 'half-up' && remainder * 2n >= denominator)
      ? 1n
      : 0n)
  );
}
export function valueAtRate(
  source: Quantity,
  destination: 'fiat:MYR' | 'fiat:THB',
  rate: { numerator: string; denominator: string; rounding: 'down' | 'up' | 'half-up' },
): Quantity {
  if (!/^[1-9]\d{0,37}$/.test(rate.numerator) || !/^[1-9]\d{0,37}$/.test(rate.denominator))
    throw new Error('INVALID_RATE');
  // Rate is destination whole units per source whole unit; quantities never cross-add.
  const value = divideRounded(
    unitsOf(source) * BigInt(rate.numerator) * 10n ** BigInt(assetRegistry[destination].decimals),
    BigInt(rate.denominator) * 10n ** BigInt(assetRegistry[assetOf(source)].decimals),
    rate.rounding,
  );
  return quantity(destination, value);
}
export function toDisplayMoney(value: Quantity): Money {
  const units = unitsOf(value),
    asset = assetRegistry[assetOf(value)];
  if (asset.kind === 'token' && units % 10000n === 0n)
    return { currency: 'USDC', minor: (units / 10000n).toString(), exponent: 2 };
  return { currency: asset.code, minor: units.toString(), exponent: asset.decimals };
}
