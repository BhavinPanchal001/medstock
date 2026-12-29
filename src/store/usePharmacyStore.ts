import type { ReturnSelection } from '@/types/pharmacy';
import { create } from 'zustand';
import { api, session, setSession, showError, write } from '@/services/api';
import { toast } from 'sonner';
import { useBillingDraft, type HeldCart } from '@/store/useBillingDraft';
import type { StockImportEntry } from '@/services/stockImport';
import type {
  AppSettings,
  Customer,
  ExpenseRecord,
  Medicine,
  OpeningStockEntry,
  PaymentMethod,
  PharmacyDatabaseSnapshot,
  PurchaseDraftLine,
  PurchaseInvoice,
  PurchaseReconciliation,
  Rack,
  SaleInvoice,
  SaleItem,
  StaffMember,
  StoreProfile,
  Supplier,
  SyncStatus,
} from '@/types/pharmacy';

type Draft = {
  created_at: string;
  id: string;
  data: { label: string; kind: 'bill' | 'purchase'; payload: Record<string, unknown> };
};
type Workspace = PharmacyDatabaseSnapshot & { activeStaffId: string };
const empty: PharmacyDatabaseSnapshot = {
  storeProfile: {
    storeId: '',
    name: '',
    address: '',
    tagline: '',
    phone: '',
    gstin: '',
    drugLicenceNo: '',
  },
  settings: {
    invoicePrefix: '',
    defaultGstPercent: 0,
    printGstBreakup: false,
    autoFefoSelection: true,
    thermalPaperWidth: '80mm',
    compactTables: false,
  },
  staff: [],
  medicines: [],
  batches: [],
  racks: [],
  locations: [],
  movements: [],
  customers: [],
  suppliers: [],
  sales: [],
  purchases: [],
  expenses: [],
  invoiceCounter: 0,
  idCounter: 0,
};
let generation = 0;
let draftQueue = Promise.resolve();
let purchaseDraft: Draft | undefined;
export function readPurchaseDraft() {
  return purchaseDraft?.data.payload ?? {};
}
export function autosave(payload: Record<string, unknown> | null) {
  const token = session();
  const state = usePharmacyStore.getState();
  const actor = state.snapshot.staff.find((s) => s.id === state.activeStaffId);
  if (!actor || !(actor.role === 'owner' || actor.permissions.purchases)) return;
  draftQueue = draftQueue
    .catch(() => {})
    .then(async () => {
      if (!token || token !== session()) return;
      const id = purchaseDraft?.id;
      if (!payload) {
        if (id) await write(state.activeStaffId, '/drafts/' + id, 'DELETE');
        purchaseDraft = undefined;
      } else {
        const data = { kind: 'purchase', label: 'Purchase entry', payload };
        if (JSON.stringify(payload) === JSON.stringify(readPurchaseDraft())) return;
        const saved = await write<Draft>(
          state.activeStaffId,
          id ? '/drafts/' + id : '/drafts',
          id ? 'PUT' : 'POST',
          data,
        );
        if (token === session()) purchaseDraft = saved;
      }
    });
  draftQueue.catch(showError);
  return draftQueue;
}
interface PharmacyStoreState {
  snapshot: PharmacyDatabaseSnapshot;
  isLoggedIn: boolean;
  activeStaffId: string;
  sidebarCollapsed: boolean;
  syncStatus: SyncStatus;

  // Cross-screen navigation handoff filters
  expiryFilterBucket: 'all' | 'expired' | 'within30' | '31to60' | '61to90';
  finderQuery: string;
  selectedFinderMedId: string;
  selectedRackSection: string;

  // Auth / Layout
  loading: boolean;
  loginAs: (phone: string, password: string, storeCode?: string) => Promise<void>;
  refresh: () => Promise<void>;
  hold: (cart: Omit<HeldCart, 'id' | 'heldAt'>) => Promise<void>;
  resume: (id: string) => Promise<void>;
  logoutToSetup: () => void;
  toggleSidebar: () => void;

  // Cross-screen handoffs
  setExpiryFilterBucket: (bucket: 'all' | 'expired' | 'within30' | '31to60' | '61to90') => void;
  setFinderFocus: (medId: string, query?: string) => void;
  setSelectedRackSection: (code: string) => void;

  // Domain Actions
  addOpeningStock: (entry: OpeningStockEntry) => Promise<void>;
  importStockItems: (entries: StockImportEntry[]) => Promise<{ row: number; medicineId: string }[]>;
  completeSale: (params: {
    customer: Customer;
    paymentMethod: PaymentMethod;
    items: SaleItem[];
    discountPaise: number;
  }) => Promise<SaleInvoice>;
  returnSaleInvoice: (invoiceId: string, reason: string, lines?: ReturnSelection[], expectedReturns?: number) => Promise<void>;
  recordPurchase: (params: {
    supplierId: string;
    invoiceNumber: string;
    invoiceDate: string;
    terms: 'cash' | 'credit';
    dueDate?: string;
    lines: PurchaseDraftLine[];
    roundOffPaise?: number;
    reconciliation?: PurchaseReconciliation;
  }) => Promise<PurchaseInvoice>;
  returnPurchaseInvoice: (purchaseId: string, reason: string, lines?: ReturnSelection[], expectedReturns?: number) => Promise<void>;
  adjustStock: (params: {
    batchId: string;
    sectionCode: string;
    expectedQuantityBaseUnits: number;
    newQuantityBaseUnits: number;
    reason: string;
  }) => Promise<void>;
  moveStock: (params: {
    batchId: string;
    fromSectionCode: string;
    toSectionCode: string;
    quantityBaseUnits: number;
  }) => Promise<void>;
  quarantineBatch: (batchId: string, reason: string) => Promise<void>;
  returnExpiredBatchToSupplier: (batchId: string, reason: string) => Promise<void>;
  upsertMedicine: (med: Medicine) => Promise<Medicine>;
  upsertRack: (rack: Rack) => Promise<void>;
  addSupplier: (supplier: Supplier) => Promise<Supplier>;
  upsertCustomer: (customer: Customer) => Promise<Customer>;
  recordCustomerPayment: (customerId: string, amountPaise: number) => Promise<void>;
  recordSupplierPayment: (supplierId: string, amountPaise: number) => Promise<void>;
  addExpense: (expense: ExpenseRecord) => Promise<void>;
  updateStaffMember: (member: StaffMember) => Promise<void>;
  updateStoreProfile: (profile: StoreProfile, settings: AppSettings) => Promise<void>;
  updateSettings: (settings: AppSettings) => Promise<void>;
  resetDemoData: () => void;
}

function clearSession() {
  generation++;
  setSession();
  purchaseDraft = undefined;
  draftQueue = Promise.resolve();
  useBillingDraft.getState().reset();
  usePharmacyStore.setState({
    snapshot: empty,
    isLoggedIn: false,
    loading: false,
    activeStaffId: '',
    finderQuery: '',
    selectedFinderMedId: '',
    expiryFilterBucket: 'all',
    selectedRackSection: '',
  });
}
async function refresh() {
  const current = ++generation;
  const snapshot = await api<Workspace>('/workspace');
  if (current !== generation) return;
  usePharmacyStore.setState({ snapshot, activeStaffId: snapshot.activeStaffId });
}
async function restore() {
  const token = session();
  const [snapshot, drafts] = await Promise.all([api<Workspace>('/workspace'), api<Draft[]>('/drafts')]);
  if (!token || token !== session()) return;
  purchaseDraft = drafts.find((d) => d.data.kind === 'purchase' && d.data.label === 'Purchase entry');
  const held = drafts.filter(
    (d) => d.data.kind === 'bill' && Array.isArray(d.data.payload.lines) && d.data.payload.customer,
  );
  useBillingDraft
    .getState()
    .setHeldCarts(
      held.map(
        (d) => ({ ...d.data.payload, id: d.id, label: d.data.label, heldAt: d.created_at }) as HeldCart,
      ),
    );
  usePharmacyStore.setState({
    snapshot,
    isLoggedIn: true,
    loading: false,
    activeStaffId: snapshot.activeStaffId,
  });
}
let saving = false;
async function save<T = void>(path: string, data: unknown, method = 'POST'): Promise<T> {
  if (saving) throw Error('Wait for the current save to finish');
  saving = true;
  try {
    const result = await write<T>(usePharmacyStore.getState().activeStaffId, path, method, data);
    try {
      await refresh();
    } catch {
      toast.warning('Saved. Reload to refresh the latest data.');
    }
    return result;
  } finally {
    saving = false;
  }
}

export const usePharmacyStore = create<PharmacyStoreState>((set, get) => ({
  snapshot: empty,
  isLoggedIn: false,
  loading: !!session(),
  activeStaffId: '',
  sidebarCollapsed: false,
  syncStatus: 'synced',
  expiryFilterBucket: 'all',
  finderQuery: '',
  selectedFinderMedId: '',
  selectedRackSection: 'A-01-01',
  loginAs: async (phone, password, storeCode) => {
    const result = await api<{ token: string }>('/auth/login', 'POST', { phone, password, ...(storeCode ? { storeCode } : {}) });
    setSession(result.token);
    try {
      await restore();
    } catch (error) {
      clearSession();
      throw error;
    }
  },
  refresh,
  logoutToSetup: async () => {
    try {
      await draftQueue.catch(() => {});
      await api('/auth/logout', 'POST', {});
    } catch {
      toast.warning('Local sign-out only. Server logout could not be confirmed.');
    } finally {
      clearSession();
    }
  },
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  setExpiryFilterBucket: (bucket) => set({ expiryFilterBucket: bucket }),
  setFinderFocus: (medId, query) =>
    set((s) => ({
      selectedFinderMedId: medId,
      finderQuery: query !== undefined ? query : s.finderQuery,
    })),
  setSelectedRackSection: (code) => set({ selectedRackSection: code }),

  hold: async (cart) => {
    const result = await write<Draft>(get().activeStaffId, '/drafts', 'POST', {
      kind: 'bill',
      label: cart.label,
      payload: cart,
    });
    useBillingDraft
      .getState()
      .setHeldCarts((list) => [{ ...cart, id: result.id, heldAt: result.created_at }, ...list]);
  },
  resume: async (id) => {
    await write(get().activeStaffId, '/drafts/' + id, 'DELETE');
    useBillingDraft.getState().setHeldCarts((list) => list.filter((item) => item.id !== id));
  },
  completeSale: ({ customer, items, ...rest }) =>
    save<SaleInvoice>('/sales', {
      ...rest,
      customerId: customer.id,
      items: items.map(({ medicineId, batchId, sectionCode, unitType, quantity, discountPercent }) => ({
        medicineId,
        batchId,
        sectionCode,
        unitType,
        quantity,
        discountPercent,
      })),
    }),
  returnSaleInvoice: (id, reason, lines, expectedReturns) => save('/sales/' + id + '/return', lines ? { reason, lines, expectedReturns } : { reason }),
  recordPurchase: async (input) => {
    await draftQueue;
    const receipt = await save<PurchaseInvoice>('/purchases', { ...input, draftId: purchaseDraft?.id });
    purchaseDraft = undefined;
    return receipt;
  },
  returnPurchaseInvoice: (id, reason, lines, expectedReturns) => save('/purchases/' + id + '/return', lines ? { reason, lines, expectedReturns } : { reason }),
  addOpeningStock: (entry) => save('/stock/opening', entry),
  importStockItems: (entries) => save('/stock/import', { entries }),
  adjustStock: (data) => save('/stock/adjust', data),
  moveStock: (data) => save('/stock/transfer', data),
  quarantineBatch: (id, reason) => save('/batches/' + id + '/quarantine', { reason }),
  returnExpiredBatchToSupplier: (id, reason) => save('/batches/' + id + '/supplier-return', { reason }),
  upsertMedicine: ({ id, storeId: _storeId, ...data }) =>
    get().snapshot.medicines.some((m) => m.id === id)
      ? save<Medicine>('/medicines/' + id, data, 'PUT')
      : save<Medicine>('/medicines', data),
  upsertRack: (rack) =>
    get().snapshot.racks.some((r) => r.code === rack.code)
      ? save('/racks/' + rack.code, rack, 'PUT')
      : save('/racks', rack),
  addSupplier: ({ id, storeId: _storeId, outstandingPaise: _balance, ...data }) =>
    get().snapshot.suppliers.some((s) => s.id === id)
      ? save<Supplier>('/suppliers/' + id, data, 'PUT')
      : save<Supplier>('/suppliers', data),
  upsertCustomer: ({ id, name, phone, address }) =>
    get().snapshot.customers.some((c) => c.id === id)
      ? save<Customer>('/customers/' + id, { name, phone, address }, 'PUT')
      : save<Customer>('/customers', { name, phone, address }),
  recordCustomerPayment: (id, amountPaise) => save('/customers/' + id + '/payments', { amountPaise }),
  recordSupplierPayment: (id, amountPaise) => save('/suppliers/' + id + '/payments', { amountPaise }),
  addExpense: ({ id: _id, storeId: _store, ...data }) => save('/expenses', data),
  updateStaffMember: ({ id, ...data }) => save('/staff/' + id, data, 'PUT'),
  updateStoreProfile: ({ storeId: _storeId, ...profile }, settings) =>
    save('/configuration', { profile, settings }, 'PUT'),
  updateSettings: (data) => save('/settings', data, 'PUT'),
  resetDemoData: () => localStorage.removeItem('medstock_pharmacy_demo_v1'),
}));

window.addEventListener('medstock-expired', () => {
  clearSession();
  toast.error('Session expired. Sign in again.');
});
if (session())
  restore().catch((error) => {
    clearSession();
    showError(error);
  });
