import { z } from 'zod';
const str = z
  .string()
  .normalize('NFKC')
  .trim()
  .max(250)
  .regex(/^[^\0]*$/);
export const required = str.min(1);
const optional = str.default('');
export const id = required.max(90).regex(/^[a-zA-Z0-9_-]+$/);
export const day = z.iso.date();
export const money = z.int().min(0).max(1_000_000_000);
const positive = money.min(1);
const percent = z.number().min(0).max(100);
const count = z.int().min(0).max(10_000_000);
const quantity = count.min(1);
const units = quantity.max(100000);
const payment = z.enum(['cash', 'upi', 'card', 'credit']);
export const reason = z.strictObject({ reason: required });
export const invoiceReturn = z.strictObject({
  reason: required,
  expectedReturns: z.int().nonnegative().optional(),
  lines: z.array(z.strictObject({
    lineIndex: z.int().nonnegative(),
    quantity: z.int().nonnegative(),
    freePacks: z.int().nonnegative().default(0),
  })).min(1).max(1000).optional(),
});
export const settings = z.strictObject({
  invoicePrefix: required.max(24),
  defaultGstPercent: percent,
  printGstBreakup: z.boolean(),
  autoFefoSelection: z.boolean(),
  thermalPaperWidth: z.enum(['58mm', '80mm']),
  compactTables: z.boolean(),
});
const contact = { name: required, phone: optional, address: optional };
export const profile = z.strictObject({
  ...contact,
  tagline: optional,
  gstin: optional,
  drugLicenceNo: optional,
});
export const configuration = z.strictObject({ profile, settings });
export const customer = z.strictObject(contact);
export const supplier = z.strictObject({
  ...contact,
  contactPerson: optional,
  gstin: optional,
  drugLicenceNo: optional,
  alias: optional,
});
export const medicine = z.strictObject({
  brandName: required,
  genericSalt: optional,
  category: optional,
  manufacturer: required,
  strength: optional,
  form: required,
  baseUnitLabel: required,
  packUnitLabel: required,
  unitsPerPack: units,
  stripsPerBox: units,
  hsnCode: optional,
  gstPercent: percent,
  barcode: optional,
  minStockUnits: count.default(0),
  scheduleType: z.enum(['OTC', 'H', 'H1']),
  packOnly: z.boolean().default(false),
});
export const rack = z.strictObject({
  code: id.max(12).toUpperCase(),
  name: required,
  shelves: quantity.max(99),
  sectionsPerShelf: quantity.max(99),
  description: optional,
});
const details = {
  batchNumber: required,
  expiryDate: day,
  expiryMonth: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  manufactureDate: day.optional(),
  mrpPaisePerPack: positive,
  saleRatePaisePerPack: positive,
  purchaseRatePaisePerPack: money,
};
const openingFields = {
  sectionCode: id,
  quantityBaseUnits: quantity,
  batch: z.union([z.strictObject({ id }), z.strictObject(details)]),
};
export const opening = z.strictObject({ ...openingFields, medicineId: id });
export const imports = z.strictObject({
  entries: z
    .array(
      z.strictObject({ row: quantity, medicine, opening: z.strictObject({ ...openingFields, sectionCode: id.default('UNASSIGNED') }).optional() }),
    )
    .min(1)
    .max(1000),
});
export const adjust = z.strictObject({
  batchId: id,
  sectionCode: id,
  newQuantityBaseUnits: count,
  expectedQuantityBaseUnits: count.optional(),
  reason: required,
});
export const transfer = z.strictObject({
  batchId: id,
  fromSectionCode: id,
  toSectionCode: id,
  quantityBaseUnits: quantity,
});
export const purchase = z.strictObject({
  draftId: id.optional(),
  supplierId: id,
  invoiceNumber: required,
  invoiceDate: day,
  terms: z.enum(['cash', 'credit']).default('credit'),
  dueDate: day.optional(),
  lines: z
    .array(
      z.strictObject({
        ...details,
        medicineId: id,
        sectionCode: id,
        saleRatePaisePerPack: positive.optional(),
        invoicedUnit: required.optional(),
        unitsPerInvoicedPack: quantity.optional(),
        printedUnitsPerInvoicedPack: quantity.optional(),
        paidPacks: count,
        freePacks: count,
        gstPercent: percent,
        discountPaise: money.default(0),
      }),
    )
    .min(1)
    .max(500),
  roundOffPaise: z.int().min(-100).max(100).default(0),
  reconciliation: z
    .strictObject({
      printedTotalPaise: money,
      printedSubtotalPaise: money.optional(),
      printedGstPaise: money.optional(),
      excludedRows: z
        .array(z.strictObject({ description: str, batch: str, reason: required }))
        .max(500)
        .optional(),
    })
    .optional(),
});
export const sale = z.strictObject({
  customerId: id.default('walk-in'),
  paymentMethod: payment,
  discountPaise: money.default(0),
  items: z
    .array(
      z.strictObject({
        medicineId: id,
        batchId: id.optional(),
        sectionCode: id.optional(),
        unitType: z.enum(['loose', 'strip', 'pack']),
        quantity,
        discountPercent: percent.default(0),
      }),
    )
    .min(1)
    .max(250),
});
export const expense = z.strictObject({
  title: required,
  category: required,
  amountPaise: positive,
  paymentMethod: payment,
  date: day,
  note: optional,
});
export const settlement = z.strictObject({
  amountPaise: positive,
  paymentMethod: z.enum(['cash', 'upi', 'card']).default('cash'),
});
export const draft = z.strictObject({
  kind: z.enum(['bill', 'purchase']),
  label: required,
  payload: z.record(z.string(), z.unknown()),
});
export const phone = required.regex(/^\+?[0-9]{7,15}$/);
export const password = z.string().min(12).max(128);
export const login = z.strictObject({
  phone,
  password: z.string().min(1).max(128),
  storeCode: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{2,31}$/)
    .default('main'),
});
export const staff = z.strictObject({
  name: required,
  phone,
  role: z.enum(['cashier', 'pharmacist', 'owner']),
  isActive: z.boolean(),
  password: password.optional(),
  permissions: z.strictObject({
    billing: z.boolean(),
    discounts: z.boolean(),
    purchases: z.boolean(),
    inventoryAdjust: z.boolean(),
    expiryReturn: z.boolean(),
    reports: z.boolean(),
    staffSettings: z.boolean(),
  }),
});
