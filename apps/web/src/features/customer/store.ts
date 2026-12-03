import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface CartLine {
  key: string;
  itemId: string;
  sizeId: string;
  quantity: number;
  optionIds: string[];
  note: string;
  itemName: string;
  sizeName: string;
  optionNames: string[];
  unitPriceMinor: number;
}

interface CartState {
  tableToken: string | null;
  lines: CartLine[];
  setTable: (token: string) => void;
  add: (line: Omit<CartLine, 'key'>) => void;
  setQuantity: (key: string, quantity: number) => void;
  update: (key: string, line: Omit<CartLine, 'key'>) => void;
  remove: (key: string) => void;
  clear: () => void;
}

/** Section 10.1: the cart persists per table QR token; scanning another table starts empty. */
export const useCart = create<CartState>()(
  persist(
    (set) => ({
      tableToken: null,
      lines: [],
      setTable: (token) =>
        set((state) => (state.tableToken === token ? state : { tableToken: token, lines: [] })),
      add: (line) =>
        set((state) => ({
          lines: [...state.lines, { ...line, key: crypto.randomUUID() }],
        })),
      setQuantity: (key, quantity) =>
        set((state) => ({
          lines: state.lines.map((line) =>
            line.key === key ? { ...line, quantity } : line,
          ),
        })),
      update: (key, line) =>
        set((state) => ({
          lines: state.lines.map((entry) => (entry.key === key ? { ...line, key } : entry)),
        })),
      remove: (key) =>
        set((state) => ({ lines: state.lines.filter((line) => line.key !== key) })),
      clear: () => set({ lines: [] }),
    }),
    { name: 'brewmez.cart' },
  ),
);

export function cartTotal(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.unitPriceMinor * line.quantity, 0);
}

export function cartCount(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity, 0);
}
