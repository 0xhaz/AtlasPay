import type { Money } from '../contracts/index.ts';

export function formatMoney(money: Money, withCode = true): string {
  const amount = BigInt(money.minor);
  const unit = 10n ** BigInt(money.exponent);
  const whole = (amount / unit).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = money.exponent
    ? `.${(amount % unit).toString().padStart(money.exponent, '0')}`
    : '';
  return `${withCode ? `${money.currency} ` : ''}${whole}${fraction}`;
}

export function addMoney(left: Money, right: Money): Money {
  if (left.currency !== right.currency || left.exponent !== right.exponent)
    throw new Error('Cannot add different currencies or scales');
  return { ...left, minor: (BigInt(left.minor) + BigInt(right.minor)).toString() };
}
