import type { TaxRule } from '@brewmez/shared';

const LABEL: Record<TaxRule['paymentMethod'], string> = {
  cash: 'cash',
  card: 'card',
  wallet: 'wallet',
  other: 'other',
};

function percent(bps: number): string {
  return `${bps % 100 === 0 ? bps / 100 : (bps / 100).toFixed(1)}%`;
}

/** 16.12: tax is unknown until payment, so the cart and bill carry this note. */
export function taxNote(rules: TaxRule[]): string {
  if (rules.length === 0) return '';
  const parts = rules.map((rule) => `${percent(rule.rateBps)} for ${LABEL[rule.paymentMethod]}`);
  return `Tax is added when you pay: ${parts.join(', ')}.`;
}

export const NOT_A_TAX_INVOICE = 'This bill is not a tax invoice.';
