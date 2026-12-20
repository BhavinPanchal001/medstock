import { create } from 'zustand';
import type { Customer, Medicine, MedicineBatch, PaymentMethod, SaleUnitType } from '@/types/pharmacy';

export interface CartLine {
  medicine: Medicine;
  batch: MedicineBatch;
  sectionCode: string;
  availableBaseUnits: number;
  unitType: SaleUnitType;
  quantity: number;
  discountPercentInput?: string;
}

export interface HeldCart {
  id: string;
  discountRupees: string;
  paymentMethod: PaymentMethod;
  label: string;
  customer: Customer;
  lines: CartLine[];
  heldAt: string;
}

const initialDraft = {
  cart: [] as CartLine[],
  heldCarts: [] as HeldCart[],
  customerId: '',
  paymentMethod: 'upi' as PaymentMethod,
  discountRupees: '0',
};

type BillingDraft = typeof initialDraft & {
  setCart: (value: CartLine[] | ((current: CartLine[]) => CartLine[])) => void;
  setHeldCarts: (value: HeldCart[] | ((current: HeldCart[]) => HeldCart[])) => void;
  setCustomerId: (customerId: string) => void;
  setPaymentMethod: (paymentMethod: PaymentMethod) => void;
  setDiscountRupees: (discountRupees: string) => void;
  reset: () => void;
};

export const useBillingDraft = create<BillingDraft>((set) => ({
  ...initialDraft,
  setCart: (value) => set((state) => ({ cart: typeof value === 'function' ? value(state.cart) : value })),
  setHeldCarts: (value) => set((state) => ({ heldCarts: typeof value === 'function' ? value(state.heldCarts) : value })),
  setCustomerId: (customerId) => set({ customerId }),
  setPaymentMethod: (paymentMethod) => set({ paymentMethod }),
  setDiscountRupees: (discountRupees) => set({ discountRupees }),
  reset: () => set(initialDraft),
}));
