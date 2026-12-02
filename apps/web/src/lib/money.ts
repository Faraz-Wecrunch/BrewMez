/** Rupee text from a form to integer minor units; null when it is not a valid price. */
export function rupeesToMinor(value: string): number | null {
  const amount = Number(value.trim());
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round(amount * 100);
}

export function minorToRupees(minor: number): string {
  return (minor / 100).toFixed(2).replace(/\.00$/, '');
}

/** Basis points (1600) as a percent string (16), and back. */
export function bpsToPercent(bps: number): string {
  return (bps / 100).toFixed(2).replace(/\.00$/, '');
}

export function percentToBps(value: string): number | null {
  const percent = Number(value.trim());
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) return null;
  return Math.round(percent * 100);
}
