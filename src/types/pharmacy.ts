export type UserRole = 'owner' | 'pharmacist' | 'cashier';

export type PaymentMethod = 'cash' | 'upi' | 'card' | 'credit';

export type SaleUnitType = 'pack' | 'strip' | 'loose';

export type StockMovementType =
  | 'opening'
  | 'purchase'
  | 'sale'
  | 'saleReturn'
  | 'purchaseReturn'
  | 'adjustment'
  | 'transfer'
  | 'quarantine';

export type ExpiryBucket = 'expired' | 'within30' | 'days31to60' | 'days61to90' | 'safe';

export type SyncStatus = 'demo-local' | 'offline-queued' | 'synced';

export interface StoreProfile {
  storeId: string;
  name: string;
  tagline: string;
  address: string;
  phone: string;
  gstin: string;
  drugLicenceNo: string;
}

export interface StaffPermissions {
  billing: boolean;
  discounts: boolean;
  purchases: boolean;
  inventoryAdjust: boolean;
  expiryReturn: boolean;
  reports: boolean;
  staffSettings: boolean;
}

export interface StaffMember {
  id: string;
  name: string;
  role: UserRole;
  phone: string;
  isActive: boolean;
  permissions: StaffPermissions;
}

export interface Medicine {
  packOnly?: boolean;
  id: string;
  storeId: string;
  brandName: string;
  genericSalt: string;
  category: string;
  manufacturer: string;
  strength: string;
  form: string;
  baseUnitLabel: string;
  packUnitLabel: string;
  unitsPerPack: number;
  stripsPerBox: number;
  hsnCode: string;
  gstPercent: number;
  barcode: string;
  minStockUnits: number;
  scheduleType: 'OTC' | 'H' | 'H1';
}

export interface MedicineBatch {
  id: string;
  storeId: string;
  medicineId: string;
  batchNumber: string;
  expiryDate: string; // ISO date string
  expiryMonth?: string;
  manufactureDate?: string;
  mrpPaisePerPack: number;
  saleRatePaisePerPack: number;
  purchaseRatePaisePerPack: number;
  gstPercent: number;
  supplierId: string;
  isQuarantined: boolean;
  quarantineReason?: string;
  returnedToSupplier: boolean;
}

export interface OpeningStockEntry {
  medicineId: string;
  sectionCode: string;
  quantityBaseUnits: number;
  batch: { id: string } | Pick<MedicineBatch,
    'batchNumber' | 'expiryDate' | 'expiryMonth' | 'manufactureDate' |
    'mrpPaisePerPack' | 'saleRatePaisePerPack' | 'purchaseRatePaisePerPack'>;
}

export interface Rack {
  code: string;
  name: string;
  shelves: number;
  sectionsPerShelf: number;
  description: string;
}

export interface RackSection {
  code: string;
  rackCode: string;
  shelf: number;
  section: number;
  label: string;
}

export interface BatchLocation {
  id: string;
  storeId: string;
  batchId: string;
  medicineId: string;
  sectionCode: string;
  quantityBaseUnits: number;
}

export interface StockMovement {
  id: string;
  storeId: string;
  medicineId: string;
  batchId: string;
  sectionCode: string;
  type: StockMovementType;
  quantityDeltaBaseUnits: number;
  referenceId: string;
  invoiceId?: string;
  note: string;
  createdAt: string;
  actorName: string;
}

export interface Supplier {
  alias?: string;
  id: string;
  storeId: string;
  name: string;
  contactPerson: string;
  phone: string;
  gstin: string;
  address: string;
  drugLicenceNo?: string;
  outstandingPaise: number;
}

export interface Customer {
  id: string;
  storeId: string;
  name: string;
  phone: string;
  address: string;
  creditBalancePaise: number;
  totalPurchasesPaise: number;
  isWalkIn: boolean;
}

export interface ReturnSelection {
  lineIndex: number;
  quantity: number; // Sales use base units. Purchases use paid invoiced packs.
  freePacks: number;
}
export interface ReturnLine extends ReturnSelection {
  baseUnits: number;
  amountPaise: number;
  taxablePaise: number;
  gstPaise: number;
  costPaise: number;
}
export interface InvoiceReturn {
  id: string;
  createdAt: string;
  reason: string;
  actorName: string;
  method: PaymentMethod;
  amountPaise: number;
  gstPaise: number;
  costPaise: number;
  variancePaise: number;
  lines: ReturnLine[];
  complete: boolean;
}

export interface SaleItem {
  medicineId: string;
  medicineName: string;
  batchId: string;
  batchNumber: string;
  sectionCode: string;
  unitType: SaleUnitType;
  unitLabel: string;
  quantity: number;
  baseUnitsDeducted: number;
  unitPricePaise: number;
  discountPercent: number;
  gstPercent: number;
  lineSubtotalPaise: number;
  lineGstPaise: number;
  lineTotalPaise: number;
  costPaise: number;
}

export interface SaleInvoice {
  id: string;
  invoiceNumber: string;
  storeId: string;
  createdAt: string;
  customerId: string;
  customerName: string;
  paymentMethod: PaymentMethod;
  items: SaleItem[];
  subtotalPaise: number;
  discountPaise: number;
  gstPaise: number;
  totalPaise: number;
  totalCostPaise: number;
  cashierName: string;
  isReturned: boolean;
  returnReason?: string;
  returns?: InvoiceReturn[];
}

export interface PurchaseItem {
  medicineId: string;
  medicineName: string;
  batchId: string;
  batchNumber: string;
  expiryDate: string;
  expiryMonth?: string;
  manufactureDate?: string;
  invoicedUnit?: string;
  sectionCode: string;
  paidPacks: number;
  freePacks: number;
  unitsPerPack: number;
  totalBaseUnits: number;
  purchaseRatePaisePerPack: number;
  mrpPaisePerPack: number;
  gstPercent: number;
  discountPaise?: number;
  lineTotalPaise: number;
}

export interface PurchaseInvoice {
  terms?: 'cash' | 'credit';
  dueDate?: string;
  id: string;
  invoiceNumber: string;
  storeId: string;
  supplierId: string;
  supplierName: string;
  invoiceDate: string;
  items: PurchaseItem[];
  subtotalPaise: number;
  gstPaise: number;
  roundOffPaise?: number;
  totalPaise: number;
  reconciliation?: PurchaseReconciliation;
  isReturned: boolean;
  returnReason?: string;
  returns?: InvoiceReturn[];
}

export interface PurchaseReconciliation {
  printedTotalPaise: number;
  printedSubtotalPaise?: number;
  printedGstPaise?: number;
  excludedRows?: { description: string; batch: string; reason: string }[];
}

export interface PurchaseDraftLine {
  medicineId: string;
  batchNumber: string;
  expiryDate: string;
  expiryMonth?: string;
  manufactureDate?: string;
  invoicedUnit?: string;
  unitsPerInvoicedPack?: number;
  printedUnitsPerInvoicedPack?: number;
  saleRatePaisePerPack?: number;
  sectionCode: string;
  paidPacks: number;
  freePacks: number;
  purchaseRatePaisePerPack: number;
  mrpPaisePerPack: number;
  gstPercent: number;
  discountPaise?: number;
}

export interface ExpenseRecord {
  id: string;
  storeId: string;
  title: string;
  category: string;
  amountPaise: number;
  paymentMethod: PaymentMethod;
  date: string;
  note: string;
}

export interface AppSettings {
  invoicePrefix: string;
  defaultGstPercent: number;
  printGstBreakup: boolean;
  autoFefoSelection: boolean;
  thermalPaperWidth: '80mm' | '58mm';
  compactTables: boolean;
}

export interface PharmacyDatabaseSnapshot {
  invoiceReturns?: number;
  storeProfile: StoreProfile;
  settings: AppSettings;
  staff: StaffMember[];
  medicines: Medicine[];
  batches: MedicineBatch[];
  racks: Rack[];
  locations: BatchLocation[];
  movements: StockMovement[];
  suppliers: Supplier[];
  customers: Customer[];
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  expenses: ExpenseRecord[];
  invoiceCounter: number;
  idCounter: number;
}
