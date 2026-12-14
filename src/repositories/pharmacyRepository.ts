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
} from '@/types/pharmacy';

/**
 * Repository contract designed so the in-memory/localStorage demo implementation
 * can be swapped with IndexedDB (Dexie.js) + Firebase Firestore sync without
 * rewriting UI components or Zustand actions.
 */
export interface IPharmacyRepository {
  loadSnapshot(): PharmacyDatabaseSnapshot;
  saveSnapshot(snapshot: PharmacyDatabaseSnapshot): void;
  resetDemoData(): PharmacyDatabaseSnapshot;
  addOpeningStock(snapshot: PharmacyDatabaseSnapshot, entry: OpeningStockEntry, actorName: string): PharmacyDatabaseSnapshot;
  importStockItems(snapshot: PharmacyDatabaseSnapshot, entries: StockImportEntry[], actorName: string): PharmacyDatabaseSnapshot;

  completeSale(
    snapshot: PharmacyDatabaseSnapshot,
    params: {
      customer: Customer;
      paymentMethod: PaymentMethod;
      items: SaleItem[];
      discountPaise: number;
      cashierName: string;
    },
  ): { snapshot: PharmacyDatabaseSnapshot; invoice: SaleInvoice };

  returnSaleInvoice(
    snapshot: PharmacyDatabaseSnapshot,
    invoiceId: string,
    reason: string,
    actorName: string,
  ): PharmacyDatabaseSnapshot;

  recordPurchase(
    snapshot: PharmacyDatabaseSnapshot,
    params: {
      supplier: Supplier;
      invoiceNumber: string;
      invoiceDate: string;
      lines: PurchaseDraftLine[];
      roundOffPaise?: number;
      reconciliation?: PurchaseReconciliation;
      actorName: string;
    },
  ): { snapshot: PharmacyDatabaseSnapshot; purchase: PurchaseInvoice };

  returnPurchaseInvoice(
    snapshot: PharmacyDatabaseSnapshot,
    purchaseId: string,
    reason: string,
    actorName: string,
  ): PharmacyDatabaseSnapshot;

  adjustStock(
    snapshot: PharmacyDatabaseSnapshot,
    params: {
      batchId: string;
      sectionCode: string;
      newQuantityBaseUnits: number;
      reason: string;
      actorName: string;
    },
  ): PharmacyDatabaseSnapshot;

  moveStock(
    snapshot: PharmacyDatabaseSnapshot,
    params: {
      batchId: string;
      fromSectionCode: string;
      toSectionCode: string;
      quantityBaseUnits: number;
      actorName: string;
    },
  ): PharmacyDatabaseSnapshot;

  quarantineBatch(
    snapshot: PharmacyDatabaseSnapshot,
    batchId: string,
    reason: string,
    actorName: string,
  ): PharmacyDatabaseSnapshot;

  returnExpiredBatchToSupplier(
    snapshot: PharmacyDatabaseSnapshot,
    batchId: string,
    reason: string,
    actorName: string,
  ): PharmacyDatabaseSnapshot;

  upsertMedicine(snapshot: PharmacyDatabaseSnapshot, med: Medicine): PharmacyDatabaseSnapshot;
  upsertRack(snapshot: PharmacyDatabaseSnapshot, rack: Rack): PharmacyDatabaseSnapshot;
  upsertCustomer(snapshot: PharmacyDatabaseSnapshot, customer: Customer): PharmacyDatabaseSnapshot;
  recordCustomerPayment(
    snapshot: PharmacyDatabaseSnapshot,
    customerId: string,
    amountPaise: number,
  ): PharmacyDatabaseSnapshot;
  recordSupplierPayment(
    snapshot: PharmacyDatabaseSnapshot,
    supplierId: string,
    amountPaise: number,
  ): PharmacyDatabaseSnapshot;
  addExpense(snapshot: PharmacyDatabaseSnapshot, expense: ExpenseRecord): PharmacyDatabaseSnapshot;
  updateStaffMember(snapshot: PharmacyDatabaseSnapshot, member: StaffMember): PharmacyDatabaseSnapshot;
  updateStoreProfile(snapshot: PharmacyDatabaseSnapshot, profile: StoreProfile): PharmacyDatabaseSnapshot;
  updateSettings(snapshot: PharmacyDatabaseSnapshot, settings: AppSettings): PharmacyDatabaseSnapshot;
}
