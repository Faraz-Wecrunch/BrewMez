const CURRENCY_SYMBOLS: Record<string, string> = {
  PKR: 'Rs. ',
};

/**
 * The only place prices are formatted. Money is an integer number of minor units.
 * Accepts a string because PostgreSQL returns BIGINT as a string.
 */
export function formatMoney(minor: string | number | bigint, currency = 'PKR'): string {
  const value = BigInt(minor);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 100n;
  const fraction = abs % 100n;
  const grouped = new Intl.NumberFormat('en-US').format(whole);
  const decimals = fraction === 0n ? '' : `.${fraction.toString().padStart(2, '0')}`;
  const symbol = CURRENCY_SYMBOLS[currency] ?? `${currency} `;

  return `${negative ? '-' : ''}${symbol}${grouped}${decimals}`;
}

/** 16.12 integer tax: add half then round down, so halves round up. */
export function taxMinorFor(subtotalMinor: number, rateBps: number): number {
  return Math.floor((subtotalMinor * rateBps + 5000) / 10000);
}
