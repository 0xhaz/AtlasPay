import { createHash } from 'node:crypto';
import { quoteBodySchema, quoteSchema, type RouteQuote } from '../contracts/core.ts';
import { assetOf, unitsOf } from './quantities.ts';

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return JSON.stringify(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return JSON.stringify(value);
  if (typeof value !== 'object') throw new Error('NON_CANONICAL_JSON');
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (Object.getPrototypeOf(value) !== Object.prototype) throw new Error('NON_CANONICAL_JSON');
  return `{${Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
    .join(',')}}`;
}
export function digest(value: unknown): string {
  return `sha256:${createHash('sha256').update(canonicalJson(value)).digest('hex')}`;
}
export function bindQuote(body: unknown): RouteQuote {
  const parsed = quoteBodySchema.parse(body);
  return quoteSchema.parse({ ...parsed, routeDigest: digest(parsed) });
}
export function validateQuote(input: unknown, now: string): RouteQuote {
  if (!Number.isFinite(Date.parse(now)) || new Date(now).toISOString() !== now)
    throw new Error('INVALID_QUOTE_TIME');
  const quote = quoteSchema.parse(input);
  const { routeDigest, ...body } = quote;
  if (digest(body) !== routeDigest) throw new Error('QUOTE_CHANGED');
  if (quote.createdAt >= quote.expiresAt || now < quote.createdAt || now >= quote.expiresAt)
    throw new Error('QUOTE_EXPIRED');
  if (quote.feeCompleteness !== 'COMPLETE' || quote.additionalCharges.length)
    throw new Error('INCOMPLETE_COST');
  if (BigInt(quote.merchantAmount.minor) <= 0n || unitsOf(quote.sourcePrincipal) <= 0n)
    throw new Error('INVALID_AMOUNT');
  if (quote.fees.some((fee) => assetOf(fee.amount) !== assetOf(quote.totalSourceDebit)))
    throw new Error('ASSET_MISMATCH');
  const total =
    unitsOf(quote.sourcePrincipal) + quote.fees.reduce((sum, fee) => sum + unitsOf(fee.amount), 0n);
  if (total !== unitsOf(quote.totalSourceDebit)) throw new Error('FEE_TOTAL_MISMATCH');
  return quote;
}
export function compareQuotes(a: RouteQuote, b: RouteQuote, now: string): number {
  validateQuote(a, now);
  validateQuote(b, now);
  if (
    canonicalJson(a.merchantAmount) !== canonicalJson(b.merchantAmount) ||
    assetOf(a.totalSourceDebit) !== assetOf(b.totalSourceDebit)
  )
    throw new Error('OBLIGATION_OR_ASSET_MISMATCH');
  const delta = unitsOf(a.totalSourceDebit) - unitsOf(b.totalSourceDebit);
  return delta < 0n ? -1 : delta > 0n ? 1 : a.id.localeCompare(b.id, 'en');
}
