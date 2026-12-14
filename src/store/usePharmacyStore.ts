import { create } from 'zustand';
import { LocalStoragePharmacyRepository } from '@/repositories/localStorageRepository';
import { useBillingDraft } from '@/store/useBillingDraft';
import type { IPharmacyRepository } from '@/repositories/pharmacyRepository';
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

const repo: IPharmacyRepository = new LocalStoragePharmacyRepository();
const initialSnapshot = repo.loadSnapshot();
export const PURCHASE_DRAFT_KEY = 'medstock.phase1.purchaseDraft';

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
  loginAs: (staffId: string) => void;
  skipToDemo: () => void;
  logoutToSetup: () => void;
  toggleSidebar: () => void;

  // Cross-screen handoffs
  setExpiryFilterBucket: (bucket: 'all' | 'expired' | 'within30' | '31to60' | '61to90') => void;
  setFinderFocus: (medId: string, query?: string) => void;
  setSelectedRackSection: (code: string) => void;

  // Domain Actions
  addOpeningStock: (entry: OpeningStockEntry) => void;
  importStockItems: (entries: StockImportEntry[]) => Promise<void>;
  completeSale: (params: {
    customer: Customer;
    paymentMethod: PaymentMethod;
    items: SaleItem[];
    discountPaise: number;
  }) => SaleInvoice;
  returnSaleInvoice: (invoiceId: string, reason: string) => void;
  recordPurchase: (params: {
    supplierId: string;
    invoiceNumber: string;
    invoiceDate: string;
    lines: PurchaseDraftLine[];
    roundOffPaise?: number;
    reconciliation?: PurchaseReconciliation;
  }) => PurchaseInvoice;
  returnPurchaseInvoice: (purchaseId: string, reason: string) => void;
  adjustStock: (params: {
    batchId: string;
    sectionCode: string;
    newQuantityBaseUnits: number;
    reason: string;
  }) => void;
  moveStock: (params: {
    batchId: string;
    fromSectionCode: string;
    toSectionCode: string;
    quantityBaseUnits: number;
  }) => void;
  quarantineBatch: (batchId: string, reason: string) => void;
  returnExpiredBatchToSupplier: (batchId: string, reason: string) => void;
  upsertMedicine: (med: Medicine) => void;
  upsertRack: (rack: Rack) => void;
  addSupplier: (supplier: Supplier) => void;
  upsertCustomer: (customer: Customer) => void;
  recordCustomerPayment: (customerId: string, amountPaise: number) => void;
  recordSupplierPayment: (supplierId: string, amountPaise: number) => void;
  addExpense: (expense: ExpenseRecord) => void;
  updateStaffMember: (member: StaffMember) => void;
  updateStoreProfile: (profile: StoreProfile) => void;
  updateSettings: (settings: AppSettings) => void;
  resetDemoData: () => void;
}

export const usePharmacyStore = create<PharmacyStoreState>((set, get) => ({
  snapshot: initialSnapshot,
  isLoggedIn: false,
  activeStaffId: initialSnapshot.staff[0]?.id ?? 'stf_owner',
  sidebarCollapsed: false,
  syncStatus: 'demo-local',

  expiryFilterBucket: 'all',
  finderQuery: 'Dolo 650',
  selectedFinderMedId: '',
  selectedRackSection: 'A-02-03',

  loginAs: (staffId) => set({ activeStaffId: staffId, isLoggedIn: true }),
  skipToDemo: () =>
    set((s) => ({
      activeStaffId: s.snapshot.staff[0]?.id ?? 'stf_owner',
      isLoggedIn: true,
    })),
  logoutToSetup: () => {
    useBillingDraft.getState().reset();
    set({ isLoggedIn: false });
  },
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  setExpiryFilterBucket: (bucket) => set({ expiryFilterBucket: bucket }),
  setFinderFocus: (medId, query) =>
    set((s) => ({
      selectedFinderMedId: medId,
      finderQuery: query !== undefined ? query : s.finderQuery,
    })),
  setSelectedRackSection: (code) => set({ selectedRackSection: code }),

  completeSale: (params) => {
    const state = get();
    const actor =
      state.snapshot.staff.find((s) => s.id === state.activeStaffId)?.name ?? 'Cashier';
    const res = repo.completeSale(state.snapshot, { ...params, cashierName: actor });
    set({ snapshot: res.snapshot });
    return res.invoice;
  },

  returnSaleInvoice: (invoiceId, reason) => {
    const state = get();
    const actor =
      state.snapshot.staff.find((s) => s.id === state.activeStaffId)?.name ?? 'Staff';
    set({ snapshot: repo.returnSaleInvoice(state.snapshot, invoiceId, reason, actor) });
  },

  recordPurchase: ({ supplierId, invoiceNumber, invoiceDate, lines, roundOffPaise, reconciliation }) => {
    const state = get();
    const supplier = state.snapshot.suppliers.find((s) => s.id === supplierId);
    if (!supplier) throw new Error('Supplier not found');
    const actor =
      state.snapshot.staff.find((s) => s.id === state.activeStaffId)?.name ?? 'Owner';
    const res = repo.recordPurchase(state.snapshot, {
      supplier,
      invoiceNumber,
      invoiceDate,
      lines,
      roundOffPaise,
      reconciliation,
      actorName: actor,
    });
    set({ snapshot: res.snapshot });
    return res.purchase;
  },

  returnPurchaseInvoice: (purchaseId, reason) => {
    const state = get();
    const actor =
      state.snapshot.staff.find((s) => s.id === state.activeStaffId)?.name ?? 'Owner';
    set({ snapshot: repo.returnPurchaseInvoice(state.snapshot, purchaseId, reason, actor) });
  },

  addOpeningStock: (entry) => {
    const state = get();
    const actor = state.snapshot.staff.find((item) => item.id === state.activeStaffId)?.name ?? 'Staff';
    set({ snapshot: repo.addOpeningStock(state.snapshot, entry, actor) });
  },

  adjustStock: (params) => {
    const state = get();
    const actor =
      state.snapshot.staff.find((s) => s.id === state.activeStaffId)?.name ?? 'Staff';
    set({ snapshot: repo.adjustStock(state.snapshot, { ...params, actorName: actor }) });
  },

  moveStock: (params) => {
    const state = get();
    const actor =
      state.snapshot.staff.find((s) => s.id === state.activeStaffId)?.name ?? 'Staff';
    set({ snapshot: repo.moveStock(state.snapshot, { ...params, actorName: actor }) });
  },

  quarantineBatch: (batchId, reason) => {
    const state = get();
    const actor =
      state.snapshot.staff.find((s) => s.id === state.activeStaffId)?.name ?? 'Staff';
    set({ snapshot: repo.quarantineBatch(state.snapshot, batchId, reason, actor) });
  },

  returnExpiredBatchToSupplier: (batchId, reason) => {
    const state = get();
    const actor =
      state.snapshot.staff.find((s) => s.id === state.activeStaffId)?.name ?? 'Staff';
    set({
      snapshot: repo.returnExpiredBatchToSupplier(state.snapshot, batchId, reason, actor),
    });
  },

  importStockItems: async (entries) => {
    const commit = () => {
      const { snapshot, activeStaffId } = get();
      const actor = snapshot.staff.find((item) => item.id === activeStaffId)?.name ?? 'Staff';
      set({ snapshot: repo.importStockItems(snapshot, entries, actor) });
    };
    if (navigator.locks) await navigator.locks.request('medstock-stock-import', commit);
    else commit();
  },

  upsertMedicine: (med) =>
    set((s) => ({ snapshot: repo.upsertMedicine(s.snapshot, med) })),

  upsertRack: (rack) =>
    set((s) => ({ snapshot: repo.upsertRack(s.snapshot, rack) })),

  addSupplier: (supplier) => set((state) => {
    const snapshot = { ...state.snapshot, suppliers: [...state.snapshot.suppliers, supplier] };
    repo.saveSnapshot(snapshot);
    return { snapshot };
  }),

  upsertCustomer: (customer) =>
    set((s) => ({ snapshot: repo.upsertCustomer(s.snapshot, customer) })),

  recordCustomerPayment: (customerId, amountPaise) =>
    set((s) => ({
      snapshot: repo.recordCustomerPayment(s.snapshot, customerId, amountPaise),
    })),

  recordSupplierPayment: (supplierId, amountPaise) =>
    set((s) => ({
      snapshot: repo.recordSupplierPayment(s.snapshot, supplierId, amountPaise),
    })),

  addExpense: (expense) =>
    set((s) => ({ snapshot: repo.addExpense(s.snapshot, expense) })),

  updateStaffMember: (member) =>
    set((s) => ({ snapshot: repo.updateStaffMember(s.snapshot, member) })),

  updateStoreProfile: (profile) =>
    set((s) => ({ snapshot: repo.updateStoreProfile(s.snapshot, profile) })),

  updateSettings: (settings) =>
    set((s) => ({ snapshot: repo.updateSettings(s.snapshot, settings) })),

  resetDemoData: () => {
    useBillingDraft.getState().reset();
    try {
      sessionStorage.removeItem(PURCHASE_DRAFT_KEY);
    } catch {
      // Reset remains usable if session storage is unavailable.
    }
    const fresh = repo.resetDemoData();
    set({
      snapshot: fresh,
      activeStaffId: fresh.staff[0]?.id ?? 'stf_owner',
      expiryFilterBucket: 'all',
      finderQuery: 'Dolo 650',
      selectedFinderMedId: '',
      selectedRackSection: 'A-02-03',
    });
  },
}));
