import { formatMoney } from '@brewmez/shared';
import type { CartLine } from './store';
import { cartCount, cartTotal } from './store';

/**
 * Section 10.1: sticky bottom bar with the cart total. The View cart action lands with C4 in
 * chunk 6, so the button stays disabled until then.
 */
export function CartBar({ lines, currency }: { lines: CartLine[]; currency: string }) {
  if (lines.length === 0) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white p-3">
      <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">
            {cartCount(lines)} {cartCount(lines) === 1 ? 'item' : 'items'}
          </p>
          <p className="text-base font-semibold text-slate-900">
            {formatMoney(cartTotal(lines), currency)}
          </p>
        </div>
        <button
          type="button"
          disabled
          title="Cart and checkout arrive with chunk 6"
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white opacity-50"
        >
          View cart
        </button>
      </div>
    </div>
  );
}
