import { createInitialSnapshot, STORE_ID } from '@/mock/seedData';
import type {
  AppSettings,
  BatchLocation,
  Customer,
  ExpenseRecord,
  Medicine,
  MedicineBatch,
  OpeningStockEntry,
  PaymentMethod,
  PharmacyDatabaseSnapshot,
  PurchaseDraftLine,
  PurchaseInvoice,
  PurchaseReconciliation,
  PurchaseItem,
  Rack,
  SaleInvoice,
  SaleItem,
  StaffMember,
  StockMovement,
  StoreProfile,
  Supplier,
} from '@/types/pharmacy';
import { isBatchExpired } from '@/utils/formatters';
import { getAllSections, REVIEW_SECTION } from '@/services/pharmacySelectors';
import { purchaseLineTotals, reconcilePurchaseTotals } from '@/services/purchaseTotals';
import { stockImportConflicts, type StockImportEntry } from '@/services/stockImport';
import type { IPharmacyRepository } from './pharmacyRepository';

const STORAGE_KEY = 'medstock_pharmacy_demo_v1';

function nextId(snapshot: PharmacyDatabaseSnapshot, prefix: string): { id: string; nextCounter: number } {
  const nextCounter = snapshot.idCounter + 1;
  return { id: `${prefix}_${nextCounter}`, nextCounter };
}

export class LocalStoragePharmacyRepository implements IPharmacyRepository {
  loadSnapshot(): PharmacyDatabaseSnapshot {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PharmacyDatabaseSnapshot;
        if (parsed && Array.isArray(parsed.medicines) && parsed.medicines.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Fallback to fresh seed
    }
    const fresh = createInitialSnapshot();
    this.saveSnapshot(fresh);
    return fresh;
  }

  saveSnapshot(snapshot: PharmacyDatabaseSnapshot): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota errors in private browsing
    }
  }

  resetDemoData(): PharmacyDatabaseSnapshot {
    const fresh = createInitialSnapshot();
    this.saveSnapshot(fresh);
    return fresh;
  }

  completeSale(
    snapshot: PharmacyDatabaseSnapshot,
    params: {
      customer: Customer;
      paymentMethod: PaymentMethod;
      items: SaleItem[];
      discountPaise: number;
      cashierName: string;
    },
  ): { snapshot: PharmacyDatabaseSnapshot; invoice: SaleInvoice } {
    if (params.items.length === 0) {
      throw new Error('Cannot complete sale with an empty cart.');
    }
    const now = new Date();
    const batchMap = new Map(snapshot.batches.map((b) => [b.id, b]));
    const locations = snapshot.locations.map((l) => ({ ...l }));
    const movements = [...snapshot.movements];
    let idCounter = snapshot.idCounter;

    const requestedByLocation = new Map<string, number>();
    for (const item of params.items) {
      if (item.quantity <= 0 || item.baseUnitsDeducted <= 0) {
        throw new Error(`Invalid quantity for ${item.medicineName}.`);
      }
      const batch = batchMap.get(item.batchId);
      if (!batch || batch.isQuarantined || batch.returnedToSupplier || isBatchExpired(batch, now)) {
        throw new Error(`Batch ${item.batchNumber} (${item.medicineName}) is expired or quarantined.`);
      }
      const loc = locations.find(
        (l) => l.batchId === item.batchId && l.sectionCode === item.sectionCode,
      );
      const requested = loc ? (requestedByLocation.get(loc.id) ?? 0) + item.baseUnitsDeducted : 0;
      if (!loc || loc.sectionCode === REVIEW_SECTION || loc.quantityBaseUnits < requested) {
        throw new Error(
          `Insufficient stock for ${item.medicineName} (${item.batchNumber}) at ${item.sectionCode}.`,
        );
      }
      requestedByLocation.set(loc.id, requested);
    }

    const invNo = `${snapshot.storeProfile ? snapshot.settings.invoicePrefix : 'INV-'}${snapshot.invoiceCounter
      .toString()
      .padStart(4, '0')}`;
    const invoiceId = `inv_${++idCounter}`;

    let subtotal = 0;
    let gstTotal = 0;
    let grossTotal = 0;
    let totalCost = 0;

    for (const item of params.items) {
      subtotal += item.lineSubtotalPaise;
      gstTotal += item.lineGstPaise;
      grossTotal += item.lineTotalPaise;
      totalCost += item.costPaise;

      const loc = locations.find(
        (l) => l.batchId === item.batchId && l.sectionCode === item.sectionCode,
      )!;
      loc.quantityBaseUnits -= item.baseUnitsDeducted;

      idCounter += 1;
      movements.unshift({
        id: `mov_${idCounter}`,
        storeId: STORE_ID,
        medicineId: item.medicineId,
        batchId: item.batchId,
        sectionCode: item.sectionCode,
        type: 'sale',
        quantityDeltaBaseUnits: -item.baseUnitsDeducted,
        referenceId: invNo,
        invoiceId,
        note: `Sale ${item.quantity} ${item.unitLabel}`,
        createdAt: now.toISOString(),
        actorName: params.cashierName,
      });
    }

    const finalTotal = Math.max(0, grossTotal - params.discountPaise);
    const invoice: SaleInvoice = {
      id: invoiceId,
      invoiceNumber: invNo,
      storeId: STORE_ID,
      createdAt: now.toISOString(),
      customerId: params.customer.id,
      customerName: params.customer.name,
      paymentMethod: params.paymentMethod,
      items: params.items,
      subtotalPaise: subtotal,
      discountPaise: params.discountPaise,
      gstPaise: gstTotal,
      totalPaise: finalTotal,
      totalCostPaise: totalCost,
      cashierName: params.cashierName,
      isReturned: false,
    };

    const customers = snapshot.customers.map((c) =>
      c.id === params.customer.id
        ? {
            ...c,
            totalPurchasesPaise: c.totalPurchasesPaise + finalTotal,
            creditBalancePaise:
              params.paymentMethod === 'credit'
                ? c.creditBalancePaise + finalTotal
                : c.creditBalancePaise,
          }
        : c,
    );

    const nextSnapshot: PharmacyDatabaseSnapshot = {
      ...snapshot,
      locations,
      movements,
      customers,
      sales: [invoice, ...snapshot.sales],
      invoiceCounter: snapshot.invoiceCounter + 1,
      idCounter,
    };
    this.saveSnapshot(nextSnapshot);
    return { snapshot: nextSnapshot, invoice };
  }

  returnSaleInvoice(
    snapshot: PharmacyDatabaseSnapshot,
    invoiceId: string,
    reason: string,
    actorName: string,
  ): PharmacyDatabaseSnapshot {
    const target = snapshot.sales.find((s) => s.id === invoiceId);
    if (!target || target.isReturned) return snapshot;

    const now = new Date().toISOString();
    const locations = snapshot.locations.map((l) => ({ ...l }));
    const movements = [...snapshot.movements];
    let idCounter = snapshot.idCounter;

    for (const item of target.items) {
      const existing = locations.find(
        (l) => l.batchId === item.batchId && l.sectionCode === REVIEW_SECTION,
      );
      if (existing) {
        existing.quantityBaseUnits += item.baseUnitsDeducted;
      } else {
        idCounter += 1;
        locations.push({
          id: `loc_${idCounter}`,
          storeId: STORE_ID,
          batchId: item.batchId,
          medicineId: item.medicineId,
          sectionCode: REVIEW_SECTION,
          quantityBaseUnits: item.baseUnitsDeducted,
        });
      }
      idCounter += 1;
      movements.unshift({
        id: `mov_${idCounter}`,
        storeId: STORE_ID,
        medicineId: item.medicineId,
        batchId: item.batchId,
        sectionCode: REVIEW_SECTION,
        type: 'saleReturn',
        quantityDeltaBaseUnits: item.baseUnitsDeducted,
        referenceId: target.invoiceNumber,
        invoiceId: target.id,
        note: `Sales return: ${reason}`,
        createdAt: now,
        actorName,
      });
    }

    const sales = snapshot.sales.map((s) =>
      s.id === invoiceId ? { ...s, isReturned: true, returnReason: reason } : s,
    );

    const nextSnapshot = { ...snapshot, locations, movements, sales, idCounter };
    this.saveSnapshot(nextSnapshot);
    return nextSnapshot;
  }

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
  ): { snapshot: PharmacyDatabaseSnapshot; purchase: PurchaseInvoice } {
    if (!params.lines.length) throw new Error('Add at least one medicine line before receiving stock.');
    const medMap = new Map(snapshot.medicines.map((m) => [m.id, m]));
    const batches = snapshot.batches.map((b) => ({ ...b }));
    const locations = snapshot.locations.map((l) => ({ ...l }));
    const movements = [...snapshot.movements];
    let idCounter = snapshot.idCounter;
    const now = new Date().toISOString();

    let subtotal = 0;
    let gstTotal = 0;
    const purchaseItems: PurchaseItem[] = [];
    const batchCosts = new Map<string, { quantity: number; value: number }>();
    const purchaseId = `pur_${++idCounter}`;
    if (snapshot.purchases.some((purchase) =>
      purchase.supplierId === params.supplier.id &&
      purchase.invoiceNumber.toLowerCase() === params.invoiceNumber.toLowerCase(),
    )) {
      throw new Error('This supplier invoice has already been recorded.');
    }

    for (const line of params.lines) {
      const med = medMap.get(line.medicineId);
      if (!med) throw new Error('A medicine on this purchase is no longer available.');
      const unitsPerInvoicedPack = line.unitsPerInvoicedPack ?? med.unitsPerPack;
      const totalPacks = line.paidPacks + line.freePacks;
      const totalUnits = totalPacks * unitsPerInvoicedPack;
      if (!Number.isSafeInteger(unitsPerInvoicedPack) || unitsPerInvoicedPack < 1 ||
          ![line.paidPacks, line.freePacks].every((quantity) => Number.isSafeInteger(quantity) && quantity >= 0) ||
          !Number.isSafeInteger(totalUnits) || totalUnits < 1) {
        throw new Error('Check billed units and quantities before receiving stock.');
      }
      if (line.printedUnitsPerInvoicedPack !== undefined && unitsPerInvoicedPack !== line.printedUnitsPerInvoicedPack) {
        throw new Error('The selected billed pack does not match the printed pack size.');
      }
      const saleRate = line.saleRatePaisePerPack ?? Math.round(line.mrpPaisePerPack * 0.94);
      const { subtotal: lineSub, gst: lineGst } = purchaseLineTotals(line);
      subtotal += lineSub;
      gstTotal += lineGst;

      let batch = batches.find(
        (b) =>
          b.medicineId === med.id &&
          b.batchNumber.toLowerCase() === line.batchNumber.toLowerCase(),
      );

      if (batch) {
        if (batch.expiryDate.slice(0, 10) !== line.expiryDate.slice(0, 10) ||
            batch.mrpPaisePerPack !== line.mrpPaisePerPack ||
            (batch.manufactureDate && line.manufactureDate && batch.manufactureDate !== line.manufactureDate)) {
          throw new Error(`Check expiry, manufacturing date and MRP for batch ${line.batchNumber}.`);
        }
        batch.expiryDate = line.expiryDate;
        batch.expiryMonth ??= line.expiryMonth;
        batch.manufactureDate ??= line.manufactureDate;
        batch.saleRatePaisePerPack = saleRate;
        batch.gstPercent = line.gstPercent;
      } else {
        idCounter += 1;
        batch = {
          id: `bat_${idCounter}`,
          storeId: STORE_ID,
          medicineId: med.id,
          batchNumber: line.batchNumber,
          expiryDate: line.expiryDate,
          expiryMonth: line.expiryMonth,
          manufactureDate: line.manufactureDate,
          mrpPaisePerPack: line.mrpPaisePerPack,
          saleRatePaisePerPack: saleRate,
          purchaseRatePaisePerPack: 0,
          gstPercent: line.gstPercent,
          supplierId: params.supplier.id,
          isQuarantined: false,
          returnedToSupplier: false,
        };
        batches.push(batch);
      }

      const previousCost = batchCosts.get(batch.id);
      const previousQuantity = previousCost?.quantity ?? locations
        .filter((location) => location.batchId === batch.id)
        .reduce((sum, location) => sum + location.quantityBaseUnits, 0);
      const previousValue = previousCost?.value ?? previousQuantity * batch.purchaseRatePaisePerPack;
      batchCosts.set(batch.id, {
        quantity: previousQuantity + totalUnits,
        value: previousValue + lineSub * med.unitsPerPack,
      });
      const loc = locations.find(
        (l) => l.batchId === batch!.id && l.sectionCode === line.sectionCode,
      );
      if (loc) {
        loc.quantityBaseUnits += totalUnits;
      } else {
        idCounter += 1;
        locations.push({
          id: `loc_${idCounter}`,
          storeId: STORE_ID,
          batchId: batch.id,
          medicineId: med.id,
          sectionCode: line.sectionCode,
          quantityBaseUnits: totalUnits,
        });
      }

      idCounter += 1;
      movements.unshift({
        id: `mov_${idCounter}`,
        storeId: STORE_ID,
        medicineId: med.id,
        batchId: batch.id,
        sectionCode: line.sectionCode,
        type: 'purchase',
        quantityDeltaBaseUnits: totalUnits,
        referenceId: params.invoiceNumber,
        invoiceId: purchaseId,
        note: `Purchase ${line.paidPacks}+${line.freePacks} ${line.invoicedUnit ?? med.packUnitLabel}`,
        createdAt: now,
        actorName: params.actorName,
      });

      purchaseItems.push({
        medicineId: med.id,
        medicineName: med.brandName,
        batchId: batch.id,
        batchNumber: line.batchNumber,
        expiryDate: line.expiryDate,
        expiryMonth: line.expiryMonth,
        manufactureDate: line.manufactureDate,
        invoicedUnit: line.invoicedUnit,
        sectionCode: line.sectionCode,
        paidPacks: line.paidPacks,
        freePacks: line.freePacks,
        unitsPerPack: unitsPerInvoicedPack,
        totalBaseUnits: totalUnits,
        purchaseRatePaisePerPack: line.purchaseRatePaisePerPack,
        mrpPaisePerPack: line.mrpPaisePerPack,
        gstPercent: line.gstPercent,
        discountPaise: line.discountPaise,
        lineTotalPaise: lineSub + lineGst,
      });
    }

    for (const batch of batches) {
      const cost = batchCosts.get(batch.id);
      if (cost && cost.quantity > 0) batch.purchaseRatePaisePerPack = Math.round(cost.value / cost.quantity);
    }
    const roundOffPaise = params.roundOffPaise ?? 0;
    const totals = reconcilePurchaseTotals(subtotal, gstTotal, roundOffPaise, params.lines.length, params.reconciliation);
    const total = totals.total;
    const purchase: PurchaseInvoice = {
      id: purchaseId,
      invoiceNumber: params.invoiceNumber,
      storeId: STORE_ID,
      supplierId: params.supplier.id,
      supplierName: params.supplier.name,
      invoiceDate: params.invoiceDate,
      items: purchaseItems,
      subtotalPaise: totals.subtotal,
      gstPaise: totals.gst,
      roundOffPaise,
      totalPaise: total,
      reconciliation: params.reconciliation,
      isReturned: false,
    };

    const suppliers = snapshot.suppliers.map((s) =>
      s.id === params.supplier.id
        ? { ...s, outstandingPaise: s.outstandingPaise + total }
        : s,
    );

    const nextSnapshot: PharmacyDatabaseSnapshot = {
      ...snapshot,
      batches,
      locations,
      movements,
      suppliers,
      purchases: [purchase, ...snapshot.purchases],
      idCounter,
    };
    this.saveSnapshot(nextSnapshot);
    return { snapshot: nextSnapshot, purchase };
  }

  returnPurchaseInvoice(
    snapshot: PharmacyDatabaseSnapshot,
    purchaseId: string,
    reason: string,
    actorName: string,
  ): PharmacyDatabaseSnapshot {
    const p = snapshot.purchases.find((x) => x.id === purchaseId);
    if (!p || p.isReturned) return snapshot;

    const locations = snapshot.locations.map((l) => ({ ...l }));
    const movements = [...snapshot.movements];
    let idCounter = snapshot.idCounter;
    const now = new Date().toISOString();

    for (const item of p.items) {
      const loc = locations.find(
        (l) => l.batchId === item.batchId && l.sectionCode === item.sectionCode,
      );
      if (!loc || loc.quantityBaseUnits < item.totalBaseUnits) {
        throw new Error('The full receipt quantity is unavailable at its original shelves. Review the current shelf balances.');
      }
      loc.quantityBaseUnits -= item.totalBaseUnits;
      idCounter += 1;
      movements.unshift({
          id: `mov_${idCounter}`,
          storeId: STORE_ID,
          medicineId: item.medicineId,
          batchId: item.batchId,
          sectionCode: item.sectionCode,
          type: 'purchaseReturn',
          quantityDeltaBaseUnits: -item.totalBaseUnits,
          referenceId: p.invoiceNumber,
          invoiceId: p.id,
          note: `Purchase return: ${reason}`,
          createdAt: now,
          actorName,
      });
    }

    const purchases = snapshot.purchases.map((x) =>
      x.id === purchaseId ? { ...x, isReturned: true, returnReason: reason } : x,
    );
    const suppliers = snapshot.suppliers.map((s) =>
      s.id === p.supplierId
        ? { ...s, outstandingPaise: Math.max(0, s.outstandingPaise - p.totalPaise) }
        : s,
    );

    const nextSnapshot = { ...snapshot, locations, movements, purchases, suppliers, idCounter };
    this.saveSnapshot(nextSnapshot);
    return nextSnapshot;
  }

  addOpeningStock(
    snapshot: PharmacyDatabaseSnapshot,
    entry: OpeningStockEntry,
    actorName: string,
  ): PharmacyDatabaseSnapshot {
    const next = this.applyOpeningStock(snapshot, entry, actorName);
    this.saveSnapshot(next);
    return next;
  }

  importStockItems(
    snapshot: PharmacyDatabaseSnapshot,
    entries: StockImportEntry[],
    actorName: string,
  ): PharmacyDatabaseSnapshot {
    const conflicts = stockImportConflicts(snapshot, entries);
    if (conflicts.size) {
      throw new Error([...conflicts].map(([row, errors]) => 'Row ' + row + ' — ' + errors.join(' ')).join('\n'));
    }
    if (!entries.length) return snapshot;
    if (localStorage.getItem(STORAGE_KEY) !== JSON.stringify(snapshot)) {
      throw new Error('Saved stock has changed or is unavailable. Refresh Stock and preview the workbook again.');
    }

    let next = snapshot;
    for (const { row, medicine, opening } of entries) {
      const item = { ...medicine, id: crypto.randomUUID(), storeId: snapshot.storeProfile.storeId };
      next = { ...next, medicines: [...next.medicines, item] };
      if (opening) {
        try {
          next = this.applyOpeningStock(next, { ...opening, medicineId: item.id }, actorName);
        } catch (error) {
          throw new Error('Row ' + row + ' — ' + (error instanceof Error ? error.message : 'Invalid opening stock.'));
        }
      }
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      throw new Error('The browser could not save this import. No items were imported.');
    }
    return next;
  }

  private applyOpeningStock(
    snapshot: PharmacyDatabaseSnapshot,
    entry: OpeningStockEntry,
    actorName: string,
  ): PharmacyDatabaseSnapshot {
    const { medicineId, sectionCode, quantityBaseUnits, batch: details } = entry;
    const medicine = snapshot.medicines.find((item) => item.id === medicineId);
    if (!medicine || !getAllSections(snapshot.racks).some((section) => section.code === sectionCode) ||
        !Number.isSafeInteger(quantityBaseUnits) || quantityBaseUnits < 1) {
      throw new Error('Choose a valid shelf and enter a positive whole quantity.');
    }

    let idCounter = snapshot.idCounter;
    let batch: MedicineBatch;
    let batches = snapshot.batches;
    if ('id' in details) {
      const existing = batches.find((item) => item.id === details.id && item.medicineId === medicineId);
      if (!existing || existing.returnedToSupplier) throw new Error('Choose a current batch.');
      batch = existing;
    } else {
      const batchNumber = details.batchNumber.trim();
      const prices = [details.mrpPaisePerPack, details.saleRatePaisePerPack, details.purchaseRatePaisePerPack];
      if (!batchNumber || !details.expiryDate || (details.manufactureDate && details.manufactureDate > details.expiryDate) ||
          prices.some((price) => !Number.isSafeInteger(price) || price < 0) ||
          details.saleRatePaisePerPack <= 0 || details.saleRatePaisePerPack > details.mrpPaisePerPack) {
        throw new Error('Check the batch dates and prices. The selling price must be within the printed MRP.');
      }
      if (batches.some((item) => item.medicineId === medicineId && item.batchNumber.toLowerCase() === batchNumber.toLowerCase())) {
        throw new Error('That batch already exists. Select it from the batch list.');
      }
      batch = {
        ...details,
        batchNumber,
        id: `bat_${++idCounter}`,
        storeId: medicine.storeId,
        medicineId,
        gstPercent: medicine.gstPercent,
        supplierId: '',
        isQuarantined: false,
        returnedToSupplier: false,
      };
      batches = [...batches, batch];
    }

    const existingLocation = snapshot.locations.find((item) => item.batchId === batch.id && item.sectionCode === sectionCode);
    const nextQuantity = (existingLocation?.quantityBaseUnits ?? 0) + quantityBaseUnits;
    if (!Number.isSafeInteger(nextQuantity)) throw new Error('The resulting stock quantity is too large.');
    const locations = existingLocation
      ? snapshot.locations.map((item) => item.id === existingLocation.id ? { ...item, quantityBaseUnits: nextQuantity } : item)
      : [...snapshot.locations, {
          id: `loc_${++idCounter}`,
          storeId: medicine.storeId,
          batchId: batch.id,
          medicineId,
          sectionCode,
          quantityBaseUnits,
        }];
    const movement: StockMovement = {
      id: `mov_${++idCounter}`,
      storeId: medicine.storeId,
      medicineId,
      batchId: batch.id,
      sectionCode,
      quantityDeltaBaseUnits: quantityBaseUnits,
      type: 'opening',
      referenceId: 'OPENING',
      note: 'Opening stock entered from Stock',
      createdAt: new Date().toISOString(),
      actorName,
    };
    return { ...snapshot, batches, locations, movements: [movement, ...snapshot.movements], idCounter };
  }

  adjustStock(
    snapshot: PharmacyDatabaseSnapshot,
    params: {
      batchId: string;
      sectionCode: string;
      newQuantityBaseUnits: number;
      reason: string;
      actorName: string;
    },
  ): PharmacyDatabaseSnapshot {
    if (params.newQuantityBaseUnits < 0) return snapshot;
    const loc = snapshot.locations.find(
      (l) => l.batchId === params.batchId && l.sectionCode === params.sectionCode,
    );
    if (!loc) return snapshot;

    const delta = params.newQuantityBaseUnits - loc.quantityBaseUnits;
    const locations = snapshot.locations.map((l) =>
      l.id === loc.id ? { ...l, quantityBaseUnits: params.newQuantityBaseUnits } : l,
    );
    const { id, nextCounter } = nextId(snapshot, 'mov');
    const movement: StockMovement = {
      id,
      storeId: STORE_ID,
      medicineId: loc.medicineId,
      batchId: params.batchId,
      sectionCode: params.sectionCode,
      type: 'adjustment',
      quantityDeltaBaseUnits: delta,
      referenceId: 'ADJ',
      note: params.reason,
      createdAt: new Date().toISOString(),
      actorName: params.actorName,
    };

    const nextSnapshot = {
      ...snapshot,
      locations,
      movements: [movement, ...snapshot.movements],
      idCounter: nextCounter,
    };
    this.saveSnapshot(nextSnapshot);
    return nextSnapshot;
  }

  moveStock(
    snapshot: PharmacyDatabaseSnapshot,
    params: {
      batchId: string;
      fromSectionCode: string;
      toSectionCode: string;
      quantityBaseUnits: number;
      actorName: string;
    },
  ): PharmacyDatabaseSnapshot {
    if (!Number.isSafeInteger(params.quantityBaseUnits) || params.quantityBaseUnits <= 0 ||
        params.fromSectionCode === params.toSectionCode ||
        !getAllSections(snapshot.racks).some((section) => section.code === params.toSectionCode)) {
      throw new Error('Choose a valid destination and enter a whole quantity.');
    }
    const locations: BatchLocation[] = snapshot.locations.map((l) => ({ ...l }));
    const fromLoc = locations.find(
      (l) => l.batchId === params.batchId && l.sectionCode === params.fromSectionCode,
    );
    if (!fromLoc || fromLoc.quantityBaseUnits < params.quantityBaseUnits) {
      throw new Error('The source shelf no longer has that quantity.');
    }
    const moveQty = params.quantityBaseUnits;
    fromLoc.quantityBaseUnits -= moveQty;

    let idCounter = snapshot.idCounter;
    const toLoc = locations.find(
      (l) => l.batchId === params.batchId && l.sectionCode === params.toSectionCode,
    );
    if (toLoc) {
      toLoc.quantityBaseUnits += moveQty;
    } else {
      idCounter += 1;
      locations.push({
        id: `loc_${idCounter}`,
        storeId: STORE_ID,
        batchId: params.batchId,
        medicineId: fromLoc.medicineId,
        sectionCode: params.toSectionCode,
        quantityBaseUnits: moveQty,
      });
    }

    idCounter += 1;
    const movement: StockMovement = {
      id: `mov_${idCounter}`,
      storeId: STORE_ID,
      medicineId: fromLoc.medicineId,
      batchId: params.batchId,
      sectionCode: `${params.fromSectionCode} -> ${params.toSectionCode}`,
      type: 'transfer',
      quantityDeltaBaseUnits: moveQty,
      referenceId: 'XFER',
      note: `Moved ${moveQty} units from ${params.fromSectionCode} to ${params.toSectionCode}`,
      createdAt: new Date().toISOString(),
      actorName: params.actorName,
    };

    const nextSnapshot = {
      ...snapshot,
      locations,
      movements: [movement, ...snapshot.movements],
      idCounter,
    };
    this.saveSnapshot(nextSnapshot);
    return nextSnapshot;
  }

  quarantineBatch(
    snapshot: PharmacyDatabaseSnapshot,
    batchId: string,
    reason: string,
    actorName: string,
  ): PharmacyDatabaseSnapshot {
    const target = snapshot.batches.find((b) => b.id === batchId);
    if (!target) return snapshot;

    const batches: MedicineBatch[] = snapshot.batches.map((b) =>
      b.id === batchId ? { ...b, isQuarantined: true, quarantineReason: reason } : b,
    );
    const { id, nextCounter } = nextId(snapshot, 'mov');
    const movement: StockMovement = {
      id,
      storeId: STORE_ID,
      medicineId: target.medicineId,
      batchId,
      sectionCode: 'QUARANTINE',
      type: 'quarantine',
      quantityDeltaBaseUnits: 0,
      referenceId: 'EXP-Q',
      note: `Quarantined: ${reason}`,
      createdAt: new Date().toISOString(),
      actorName,
    };
    const nextSnapshot = {
      ...snapshot,
      batches,
      movements: [movement, ...snapshot.movements],
      idCounter: nextCounter,
    };
    this.saveSnapshot(nextSnapshot);
    return nextSnapshot;
  }

  returnExpiredBatchToSupplier(
    snapshot: PharmacyDatabaseSnapshot,
    batchId: string,
    reason: string,
    actorName: string,
  ): PharmacyDatabaseSnapshot {
    const target = snapshot.batches.find((b) => b.id === batchId);
    if (!target) return snapshot;

    let cleared = 0;
    const locations = snapshot.locations.map((l) => {
      if (l.batchId === batchId && l.quantityBaseUnits > 0) {
        cleared += l.quantityBaseUnits;
        return { ...l, quantityBaseUnits: 0 };
      }
      return l;
    });
    const batches = snapshot.batches.map((b) =>
      b.id === batchId
        ? {
            ...b,
            isQuarantined: true,
            returnedToSupplier: true,
            quarantineReason: `Returned to supplier: ${reason}`,
          }
        : b,
    );
    const { id, nextCounter } = nextId(snapshot, 'mov');
    const movement: StockMovement = {
      id,
      storeId: STORE_ID,
      medicineId: target.medicineId,
      batchId,
      sectionCode: 'SUPPLIER-RET',
      type: 'purchaseReturn',
      quantityDeltaBaseUnits: -cleared,
      referenceId: 'EXP-RET',
      note: `Mock expiry return: ${reason}`,
      createdAt: new Date().toISOString(),
      actorName,
    };
    const nextSnapshot = {
      ...snapshot,
      batches,
      locations,
      movements: [movement, ...snapshot.movements],
      idCounter: nextCounter,
    };
    this.saveSnapshot(nextSnapshot);
    return nextSnapshot;
  }

  upsertMedicine(snapshot: PharmacyDatabaseSnapshot, med: Medicine): PharmacyDatabaseSnapshot {
    const exists = snapshot.medicines.some((m) => m.id === med.id);
    const medicines = exists
      ? snapshot.medicines.map((m) => (m.id === med.id ? med : m))
      : [med, ...snapshot.medicines];
    const next = { ...snapshot, medicines };
    this.saveSnapshot(next);
    return next;
  }

  upsertRack(snapshot: PharmacyDatabaseSnapshot, rack: Rack): PharmacyDatabaseSnapshot {
    const exists = snapshot.racks.some((r) => r.code === rack.code);
    const racks = exists
      ? snapshot.racks.map((r) => (r.code === rack.code ? rack : r))
      : [...snapshot.racks, rack];
    const next = { ...snapshot, racks };
    this.saveSnapshot(next);
    return next;
  }

  upsertCustomer(snapshot: PharmacyDatabaseSnapshot, customer: Customer): PharmacyDatabaseSnapshot {
    const exists = snapshot.customers.some((c) => c.id === customer.id);
    const customers = exists
      ? snapshot.customers.map((c) => (c.id === customer.id ? customer : c))
      : [...snapshot.customers, customer];
    const next = { ...snapshot, customers };
    this.saveSnapshot(next);
    return next;
  }

  recordCustomerPayment(
    snapshot: PharmacyDatabaseSnapshot,
    customerId: string,
    amountPaise: number,
  ): PharmacyDatabaseSnapshot {
    const customers = snapshot.customers.map((c) =>
      c.id === customerId
        ? { ...c, creditBalancePaise: Math.max(0, c.creditBalancePaise - amountPaise) }
        : c,
    );
    const next = { ...snapshot, customers };
    this.saveSnapshot(next);
    return next;
  }

  recordSupplierPayment(
    snapshot: PharmacyDatabaseSnapshot,
    supplierId: string,
    amountPaise: number,
  ): PharmacyDatabaseSnapshot {
    const suppliers = snapshot.suppliers.map((s) =>
      s.id === supplierId
        ? { ...s, outstandingPaise: Math.max(0, s.outstandingPaise - amountPaise) }
        : s,
    );
    const next = { ...snapshot, suppliers };
    this.saveSnapshot(next);
    return next;
  }

  addExpense(snapshot: PharmacyDatabaseSnapshot, expense: ExpenseRecord): PharmacyDatabaseSnapshot {
    const next = { ...snapshot, expenses: [expense, ...snapshot.expenses] };
    this.saveSnapshot(next);
    return next;
  }

  updateStaffMember(
    snapshot: PharmacyDatabaseSnapshot,
    member: StaffMember,
  ): PharmacyDatabaseSnapshot {
    const staff = snapshot.staff.map((s) => (s.id === member.id ? member : s));
    const next = { ...snapshot, staff };
    this.saveSnapshot(next);
    return next;
  }

  updateStoreProfile(
    snapshot: PharmacyDatabaseSnapshot,
    profile: StoreProfile,
  ): PharmacyDatabaseSnapshot {
    const next = { ...snapshot, storeProfile: profile };
    this.saveSnapshot(next);
    return next;
  }

  updateSettings(
    snapshot: PharmacyDatabaseSnapshot,
    settings: AppSettings,
  ): PharmacyDatabaseSnapshot {
    const next = { ...snapshot, settings };
    this.saveSnapshot(next);
    return next;
  }
}
