import { describe, expect, it } from 'vitest';
import { formatMoney } from './money.js';

describe('formatMoney', () => {
  it('formats whole rupees without decimals', () => {
    expect(formatMoney(136000)).toBe('Rs. 1,360');
    expect(formatMoney(52000)).toBe('Rs. 520');
    expect(formatMoney(0)).toBe('Rs. 0');
  });

  it('shows paisa only when present', () => {
    expect(formatMoney(123455)).toBe('Rs. 1,234.55');
    expect(formatMoney(5)).toBe('Rs. 0.05');
  });

  it('accepts BIGINT strings from PostgreSQL', () => {
    expect(formatMoney('136000')).toBe('Rs. 1,360');
  });

  it('handles negatives without crashing', () => {
    expect(formatMoney(-500)).toBe('-Rs. 5');
  });

  it('falls back to the currency code', () => {
    expect(formatMoney(1000, 'USD')).toBe('USD 10');
  });
});
