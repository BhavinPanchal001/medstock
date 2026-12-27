import { Picker } from '@/components/ui/Counter';
import { showError } from '@/services/api';
import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Plus, Save, ScanLine, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, ModalDialog, SectionHeader, SelectDropdown, StatusBadge } from '@/components/ui/Primitives';
import { MedicineForm, CreateRackForm, CreateSupplierForm } from '@/components/receiving/SetupForms';
import { lineWarnings, quantityWarning } from '@/services/scanReview';
import { PurchaseBillScan } from '@/components/receiving/PurchaseBillScan';
import { getAllSections, REVIEW_SECTION } from '@/services/pharmacySelectors';
import { purchaseLineTotals, reconcilePurchaseTotals } from '@/services/purchaseTotals';
import { printedPackCount, type ScannedPurchaseBill, type ScannedPurchaseLine } from '@/services/purchaseBillText';
import { autosave, readPurchaseDraft, usePharmacyStore } from '@/store/usePharmacyStore';
import type { PurchaseDraftLine } from '@/types/pharmacy';
import { businessDay as today, formatDate, formatPaise } from '@/utils/formatters';


type Setup = 'medicine' | 'rack' | 'supplier';
type Placement = { sectionCode: string; paid: string; free: string };

function readDraft(): {
  terms?: string;
  due?: string;
  supplierId?: string;
  invoiceNo?: string;
  invoiceDate?: string;
  lines?: PurchaseDraftLine[];
  scan?: ScannedPurchaseBill | null;
  roundOff?: string;
} {
  return readPurchaseDraft();
}

export function PurchasesPage() {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const recordPurchase = usePharmacyStore((s) => s.recordPurchase);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [initial] = useState(readDraft);
  const [showForm, setShowForm] = useState(
    Boolean(initial.lines?.length || initial.invoiceNo || initial.scan || params.has('new')),
  );
  const requestedInvoice = params.get('invoice');
  const [alias, setAlias] = useState(() =>
    snapshot.suppliers.find(i=>i.id===initial.supplierId)?.alias ?? '',
  );
  const [terms, setTerms] = useState(initial.terms ?? 'Cash');
  const [due, setDue] = useState(initial.due ?? '');
  const [percent, setPercent] = useState(false);
  const [history, setHistory] = useState('');
  const [supplierId, changeSupplier] = useState(initial.supplierId ?? '');
  function setSupplierId(id: string) {
    changeSupplier(id);
    setAlias(snapshot.suppliers.find(s=>s.id===id)?.alias ?? '');
  }
  const [invoiceNo, setInvoiceNo] = useState(initial.invoiceNo ?? '');
  const [invoiceDate, setInvoiceDate] = useState(initial.invoiceDate ?? today());
  const [draftLines, setDraftLines] = useState<PurchaseDraftLine[]>(initial.lines ?? []);
  const [scanOpen, setScanOpen] = useState(false);
  const [originalBill, setOriginalBill] = useState<File | null>(null);
  const [rescanIndex, setRescanIndex] = useState<number | null>(null);
  function closeScanner() {
    setRescanIndex(null);
    setScanOpen(false);
  }
  const [scan, setScan] = useState<ScannedPurchaseBill | null>(initial.scan ?? null);
  const [scanPhoto,setScanPhoto]=useState('');
  const [batchAndPackChecked, setBatchAndPackChecked] = useState('');
  const [reviewingScanRow, setReviewingScanRow] = useState<number | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [excludeRowTarget, setExcludeRowTarget] = useState<{ index: number; row: ScannedPurchaseLine } | null>(null);
  const [excludeReason, setExcludeReason] = useState('');
  const [roundOff, setRoundOff] = useState(initial.roundOff ?? '');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [rackForPlacement, setRackForPlacement] = useState<number | null>(null);
  const [lineMedId, setLineMedId] = useState('');
  const [medicineQuery, setMedicineQuery] = useState('');
  const [batch, setBatch] = useState('');
  const [expiry, setExpiry] = useState('');
  const [monthExpiry, setMonthExpiry] = useState(false);
  const [manufacture, setManufacture] = useState('');
  const [invoiceUnit, setInvoiceUnit] = useState<'pack' | 'box'>('pack');
  const [rate, setRate] = useState('');
  const [mrp, setMrp] = useState('');
  const [saleRate, setSaleRate] = useState('');
  const [purchaseDiscount, setPurchaseDiscount] = useState('');
  const [purchaseGst, setPurchaseGst] = useState('');
  const [placements, setPlacements] = useState<Placement[]>([]);

  const sections = useMemo(() => getAllSections(snapshot.racks), [snapshot.racks]);
  const medMap = useMemo(() => new Map(snapshot.medicines.map((med) => [med.id, med])), [snapshot.medicines]);
  const medicine = medMap.get(lineMedId);
  const scannedLine = reviewingScanRow === null ? undefined : scan?.lines[reviewingScanRow];
  const units = (medicine?.unitsPerPack ?? 1) * (invoiceUnit === 'box' ? (medicine?.stripsPerBox ?? 1) : 1);
  const expectedUnits = scannedLine
    ? medicine && printedPackCount(scannedLine.packing, medicine.baseUnitLabel)
    : editingIndex === null ? undefined : draftLines[editingIndex]?.printedUnitsPerInvoicedPack;
  const packMismatch = expectedUnits !== undefined && expectedUnits !== units;
  const batchPackSignature = JSON.stringify([lineMedId, batch.trim(), invoiceUnit, units, scannedLine?.packing]);
  const receivedQuantity = placements.reduce(
    (total, placement) => total + Number(placement.paid) + Number(placement.free),
    0,
  );
  const matchingMedicines = snapshot.medicines.filter(
    (med) =>
      med.id === lineMedId ||
      [med.brandName, med.genericSalt, med.strength, med.barcode]
        .join(' ')
        .toLowerCase()
        .includes(medicineQuery.trim().toLowerCase()),
  );

  const draft = useMemo(() => supplierId || invoiceNo || draftLines.length || scan
      ? {terms,due,supplierId,invoiceNo,invoiceDate,lines:draftLines,scan,roundOff}
      : null, [terms,due,supplierId,invoiceNo,invoiceDate,draftLines,scan,roundOff]);
  useEffect(() => { autosave(draft); }, [draft]);

  function startLine(index = draftLines.length) {
    const line = draftLines[index];
    const med = line && medMap.get(line.medicineId);
    setPercent(false);
    setEditingIndex(index);
    requestAnimationFrame(() => document.getElementById('line-editor')?.scrollIntoView({ block: 'nearest' }));
    setReviewingScanRow(null);
    setBatchAndPackChecked('');
    setLineMedId(line?.medicineId ?? '');
    setMedicineQuery('');
    setBatch(line?.batchNumber ?? '');
    setExpiry(line?.expiryMonth ?? line?.expiryDate.slice(0, 10) ?? '');
    setMonthExpiry(Boolean(line?.expiryMonth));
    setManufacture(line?.manufactureDate ?? '');
    setInvoiceUnit(line?.invoicedUnit === 'Box' ? 'box' : 'pack');
    setRate(line ? (line.purchaseRatePaisePerPack / 100).toFixed(2) : '');
    setMrp(line ? (line.mrpPaisePerPack / 100).toFixed(2) : '');
    setSaleRate(line ? ((line.saleRatePaisePerPack ?? line.mrpPaisePerPack) / 100).toFixed(2) : '');
    setPurchaseDiscount(line?.discountPaise ? (line.discountPaise / 100).toFixed(2) : '');
    setPurchaseGst(line ? String(line.gstPercent) : '');
    setPlacements([
      {
        sectionCode: line?.sectionCode ?? '',
        paid: line ? String(line.paidPacks) : '1',
        free: line ? String(line.freePacks) : '0',
      },
    ]);
    if (med) setMedicineQuery(med.brandName);
  }

  function startScannedLine(row: ScannedPurchaseLine, index: number) {
    startLine();
    const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
    const names = row.description
      ? snapshot.medicines.filter((item) => nameKey(item.brandName) === nameKey(row.description))
      : [];
    const matched = names.length === 1 ? names[0] : undefined;
    setReviewingScanRow(index);
    setLineMedId(matched?.id ?? '');
    setMedicineQuery(row.description);
    setBatch(row.batch);
    setExpiry(row.expiry);
    setMonthExpiry(true);
    setManufacture(row.manufactureDate ?? '');
    setRate(row.rate);
    setMrp(row.mrp);
    const useDiscountPercent = !row.discount && Boolean(row.discountPercent);
    setPercent(useDiscountPercent);
    setPurchaseDiscount(useDiscountPercent ? (row.discountPercent ?? '') : row.discount);
    setPurchaseGst(row.gst);
    setPlacements([{ sectionCode: '', paid: row.paid, free: row.free }]);
  }

  function loadScannedBill(bill: ScannedPurchaseBill, photo: string, file: File | null) {
    if (rescanIndex !== null) {
      if (!scan?.lines[rescanIndex] || bill.lines.length !== 1) return;
      setScan({ ...scan, lines: scan.lines.map((row, index) => index === rescanIndex ? bill.lines[0] : row) });
      closeScanner();
      return;
    }
    setOriginalBill(file);
    setScan(bill);
    setScanPhoto(photo);
    setScanOpen(false);
    setShowForm(true);
    const matched = snapshot.suppliers.find(
      (supplier) => supplier.name.toLowerCase() === bill.supplier.toLowerCase(),
    );
    setSupplierId(matched?.id ?? '');
    setInvoiceNo(bill.invoice);
    setInvoiceDate(bill.date);
    setRoundOff(bill.roundOff ?? '');
  }

  function updatePlacement(index: number, fields: Partial<Placement>) {
    setPlacements((current) => current.map((item, i) => (i === index ? { ...item, ...fields } : item)));
  }

  const grossPaise = placements.reduce((sum, p) => sum + Number(p.paid), 0) * Math.round(Number(rate) * 100);
  const discountPaise = Math.round(Number(purchaseDiscount) * (percent ? grossPaise / 100 : 100));
  const taxable = grossPaise - discountPaise;
  const previewTax = Math.round((taxable * Number(purchaseGst || medicine?.gstPercent || 0)) / 100);
  function saveLine() {
    if (packMismatch || (scannedLine && (batchAndPackChecked !== batchPackSignature || !purchaseDiscount.trim()))) {
      toast.error(packMismatch
        ? 'The catalogue pack does not match the printed pack. Select the correct medicine or billed unit.'
        : 'Verify the batch and pack and enter the printed discount. Enter zero when there is no discount.');
      return;
    }
    const expiryDate =
      monthExpiry && /^\d{4}-\d{2}$/.test(expiry)
        ? `${expiry}-${new Date(Number(expiry.slice(0, 4)), Number(expiry.slice(5)), 0).getDate()}`
        : expiry;
    const amounts = [rate, mrp, saleRate, purchaseDiscount].map((value) => Math.round(Number(value) * 100));
    const [cost, maximum, selling] = amounts;
    const discount = discountPaise;
    const gstPercent = purchaseGst.trim() ? Number(purchaseGst) : medicine?.gstPercent;
    if (
      !medicine ||
      !batch.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) ||
      (manufacture && manufacture > expiryDate) ||
      [rate, mrp, saleRate].some((value) => !value.trim()) ||
      amounts.some((value) => !Number.isSafeInteger(value) || value < 0) ||
      maximum <= 0 ||
      selling <= 0 ||
      selling > maximum ||
      (reviewingScanRow !== null && !purchaseGst.trim()) ||
      gstPercent === undefined ||
      !Number.isFinite(gstPercent) ||
      gstPercent < 0 ||
      gstPercent > 100
    ) {
      toast.error(
        'Check the medicine, batch dates, prices and invoice GST. Selling price must be within the printed MRP.',
      );
      return;
    }
    if (
      new Set(placements.map((item) => item.sectionCode)).size !== placements.length ||
      placements.some(
        ({ sectionCode, paid, free }) =>
          !sections.some((section) => section.code === sectionCode) ||
          ![paid, free].every((value) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value))) ||
          Number(paid) + Number(free) <= 0,
      ) ||
      !Number.isSafeInteger(receivedQuantity * units)
    ) {
      toast.error('Choose a different shelf section for each placement and enter whole quantities.');
      return;
    }
    const paidQuantity = placements.reduce((sum, item) => sum + Number(item.paid), 0);
    if ((percent && Number(purchaseDiscount) > 100) || discount > paidQuantity * cost) {
      toast.error('The discount must be within the paid line amount.');
      return;
    }
    let allocatedPaid = 0;
    let allocatedDiscount = 0;
    const lines = placements.map(({ sectionCode, paid, free }): PurchaseDraftLine => {
      allocatedPaid += Number(paid);
      const runningDiscount = paidQuantity > 0 ? Math.round((discount * allocatedPaid) / paidQuantity) : 0;
      const shelfDiscount = runningDiscount - allocatedDiscount;
      allocatedDiscount = runningDiscount;
      return {
        medicineId: medicine.id,
        batchNumber: batch.trim(),
        expiryDate,
        expiryMonth: monthExpiry ? expiry : undefined,
        manufactureDate: manufacture || undefined,
        sectionCode,
        invoicedUnit: invoiceUnit === 'box' ? 'Box' : medicine.packUnitLabel,
        unitsPerInvoicedPack: units,
        printedUnitsPerInvoicedPack: expectedUnits,
        paidPacks: Number(paid),
        freePacks: Number(free),
        purchaseRatePaisePerPack: cost,
        mrpPaisePerPack: maximum,
        saleRatePaisePerPack: selling,
        gstPercent,
        discountPaise: shelfDiscount,
      };
    });
    if (editingIndex === null) return;
    setDraftLines((current) => [
      ...current.slice(0, editingIndex),
      ...lines,
      ...current.slice(editingIndex + 1),
    ]);
    setEditingIndex(null);
    if (reviewingScanRow !== null) {
      setScan(
        (current) =>
          current && { ...current, lines: current.lines.filter((_, index) => index !== reviewingScanRow) },
      );
      setReviewingScanRow(null);
    }
  }

  async function confirmReceipt() {
    if (
      !invoiceNo.trim() ||
      !invoiceDate ||
      !snapshot.suppliers.some((supplier) => supplier.id === supplierId)
    ) {
      toast.error('Select a supplier and enter the invoice number and date.');
      return;
    }
    if (scan?.lines.length || reconciliationError) {
      toast.error('Review all scanned lines and reconcile the printed total before receiving stock.');
      return;
    }
    try {
      const receipt = await recordPurchase({
        terms: terms === 'Credit' ? 'credit' : 'cash',
        dueDate: terms === 'Credit' ? due : undefined,
        supplierId,
        invoiceNumber: invoiceNo.trim(),
        invoiceDate,
        lines: draftLines,
        roundOffPaise,
        reconciliation,
      });
      setSupplierId('');
      setTerms('Cash');
      setDue('');
      setDraftLines([]);
      setShowForm(false);
      setInvoiceNo('');
      setRoundOff('');
      setScan(null);
      setScanPhoto(''); setOriginalBill(null);
      toast.success('Purchase received. Shelf quantities are updated.');
      navigate(`/purchases/${encodeURIComponent(receipt.id)}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The purchase could not be received.');
    }
  }

  const { subtotal, gst } = draftLines.reduce(
    (total, line) => {
      const amounts = purchaseLineTotals(line);
      return { subtotal: total.subtotal + amounts.subtotal, gst: total.gst + amounts.gst };
    },
    { subtotal: 0, gst: 0 },
  );
  const paidCount = draftLines.reduce((n, line) => n + line.paidPacks, 0);
  const scanWarning = scan && quantityWarning(scan, paidCount);
  const roundOffPaise = Math.round(Number(roundOff) * 100);
  const reconciliation = scan ? {
    printedTotalPaise: scan.total.trim() ? Math.round(Number(scan.total) * 100) : NaN,
    printedSubtotalPaise: scan.printedSubtotal?.trim() ? Math.round(Number(scan.printedSubtotal) * 100) : undefined,
    printedGstPaise: scan.printedGst?.trim() ? Math.round(Number(scan.printedGst) * 100) : undefined,
    excludedRows: scan.excludedLines?.map(({ line, reason }) => ({ description: line.description, batch: line.batch, reason })),
  } : undefined;
  let reconciliationError = '';
  let total = subtotal + gst + roundOffPaise;
  try {
    total = reconcilePurchaseTotals(subtotal, gst, roundOffPaise, draftLines.length, reconciliation).total;
  } catch (error) {
    reconciliationError = error instanceof Error ? error.message : 'Check the invoice totals.';
  }
  const filteredPurchases = snapshot.purchases.filter((i) =>
    (i.invoiceNumber + ' ' + i.supplierName).toLowerCase().includes(history.trim().toLowerCase()),
  );
  const setupTitles = { medicine: 'Add Medicine', rack: 'Create Rack', supplier: 'Add Supplier' };

  if (requestedInvoice && snapshot.purchases.some((p) => p.id === requestedInvoice)) {
    return <Navigate replace to={`/purchases/${encodeURIComponent(requestedInvoice)}`} />;
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Purchases"
        subtitle="Receive a supplier invoice and put each batch on a shelf."
        action={
          <>
            <Link
              className="inline-flex h-10 items-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold hover:bg-slate-50"
              to="/purchases/returns"
            >
              Purchase Returns
            </Link>
            <Button
              variant="outline"
              disabled={editingIndex !== null || draftLines.length > 0 || !!scan}
              onClick={() => setScanOpen(true)}
            >
              <ScanLine className="size-4" /> Scan bill photo
            </Button>
            <Button disabled={editingIndex !== null} onClick={() => setShowForm((value) => !value)}>
              <Plus className="size-4" />
              {showForm ? 'Close draft' : draftLines.length || invoiceNo || scan ? 'Resume draft' : 'New purchase'}
            </Button>
          </>
        }
      />
      <div className="flex flex-wrap gap-3 text-sm font-semibold text-teal-700">
        <Link className="hover:underline" to="/suppliers">
          Suppliers
        </Link>
        <Link className="hover:underline" to="/medicines">
          Medicine catalogue
        </Link>
      </div>
      {showForm && (
        <Card className="space-y-5 p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <div className="mb-1 text-xs font-semibold text-slate-600">Supplier</div>
              <Picker
                label="Name, GSTIN or alias"
                id={supplierId}
                choose={setSupplierId}
                items={snapshot.suppliers.map((i) => ({
                  ...i,
                  detail: [i.alias, i.gstin, i.contactPerson, i.phone]
                    .filter(Boolean)
                    .join(' · '),
                }))}
              />
              <button
                className="cursor-pointer text-sm font-semibold text-teal-700"
                onClick={() => setSetup('supplier')}
              >
                Add supplier
              </button>
              {supplierId && (
                <input
                  className="counter-input w-full"
                  aria-label="Supplier alias"
                  placeholder="Optional alias"
                  value={alias}
                  onChange={(e) => {
                    setAlias(e.target.value);
                  }}
                  onBlur={async () => {
                    const supplier=snapshot.suppliers.find(i=>i.id===supplierId);
                    if(supplier && alias.trim()!==(supplier.alias??'')){
                      try{await usePharmacyStore.getState().addSupplier({...supplier,alias:alias.trim()});}
                      catch(error){setAlias(supplier.alias??'');showError(error);}
                    }
                  }}
                />
              )}
            </div>
            <Input
              label="Supplier invoice number"
              value={invoiceNo}
              onChange={(event) => setInvoiceNo(event.target.value)}
            />
            <Input
              label="Invoice date"
              type="date"
              value={invoiceDate}
              onChange={(event) => setInvoiceDate(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs font-semibold text-slate-600">
              Payment
              <SelectDropdown
                aria-label="Purchase payment"
                value={terms}
                onChange={setTerms}
                wrapperClassName="mt-1 block min-w-[120px]"
                options={[
                  { value: 'Cash', label: 'Cash' },
                  { value: 'Credit', label: 'Credit' },
                ]}
              />
            </label>
            {terms === 'Credit' && (
              <Input
                label="Due date"
                type="date"
                min={invoiceDate}
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            )}
            <small className="pb-2 text-slate-500">Terms saved with invoice</small>
          </div>
          {scan && (
            <div className="space-y-3 rounded-xl border border-teal-100 dark:border-teal-800/60 bg-teal-50 dark:bg-teal-950/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">Scanned bill review</h3>
                <div className="flex flex-wrap gap-2">
                  {!draftLines.length && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={editingIndex !== null}
                      onClick={() => setScanOpen(true)}
                    >
                      Rescan photo
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={editingIndex !== null}
                    onClick={() => setConfirmDiscardOpen(true)}
                  >
                    Discard scanned purchase
                  </Button>
                </div>
              </div>
              <p className="text-sm text-slate-700">
                {scan.supplier && `Detected supplier: ${scan.supplier}. `}
                Compare every line with the photo. Add any missed lines, check pack sizes, and assign each
                batch to a shelf.
              </p>
              {!scan.lines.length && !draftLines.length && (
                <p className="text-sm text-slate-700">
                  There are no medicine lines in this draft. Rescan the photo or add the lines manually.
                </p>
              )}
              {scanPhoto && (
                <details className="text-sm">
                  <summary className="cursor-pointer font-semibold text-teal-800">View bill photo</summary>
                  <img
                    src={scanPhoto}
                    alt="Supplier invoice being reviewed"
                    className="mt-2 max-h-[60vh] w-full rounded-lg bg-white object-contain"
                  />
                </details>
              )}
              {scanWarning &&
                <p role="alert" className="text-sm font-medium text-amber-800 dark:text-amber-300">
                  {scanWarning}
                </p>}
              {scan.lines.map((row, index) => (
                <div
                  key={index}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-2.5 text-sm"
                >
                  <div>
                    <strong>{row.description || `Printed row ${index + 1}`}</strong>
                    <p className="text-xs text-slate-600">
                      {[
                        row.batch && `Batch ${row.batch}`,
                        row.expiry && `Expiry ${row.expiry}`,
                        row.packing,
                        row.hsn && `HSN ${row.hsn}`,
                        row.paid && `Qty ${row.paid}`,
                        row.free && Number(row.free) > 0 && `Free ${row.free}`,
                        row.rate && `Purchase rate ₹${row.rate}`,
                        row.mrp && `MRP ₹${row.mrp}`,
                        row.gst && `GST ${row.gst}%`,
                        row.discount && Number(row.discount) > 0 && `Discount ₹${row.discount}`,
                        !row.discount &&
                          row.discountPercent &&
                          Number(row.discountPercent) > 0 &&
                          `Discount ${row.discountPercent}%`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {lineWarnings(row).map((warning) => (
                      <p key={warning} className="text-sm font-medium text-amber-800 dark:text-amber-300">{warning}</p>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={editingIndex !== null}
                      onClick={() => startScannedLine(row, index)}
                    >
                      Review line
                    </Button>
                    <Button size="sm" variant="outline" disabled={editingIndex !== null}
                      onClick={() => { setRescanIndex(index); setScanOpen(true); }}>
                      Rescan row
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={editingIndex !== null}
                      onClick={() => {
                        setExcludeRowTarget({ index, row });
                        setExcludeReason('');
                      }}
                    >
                      Exclude row
                    </Button>
                  </div>
                </div>
              ))}
              {scan.excludedLines?.map(({ line, reason }, index) => (
                <div key={index} className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-700">
                  <span>Excluded {line.description || 'unreadable row'} · {reason}</span>
                  <Button size="sm" variant="ghost" disabled={editingIndex !== null} onClick={() => {
                    setScan({
                      ...scan,
                      lines: [...scan.lines, line],
                      excludedLines: scan.excludedLines?.filter((_, i) => i !== index),
                    });
                  }}>Restore row</Button>
                </div>
              ))}
              <div className="grid gap-3 sm:grid-cols-3">
              <Input
                label="Printed invoice total (₹)"
                type="number"
                min="0"
                step="0.01"
                value={scan.total}
                onChange={(event) => setScan({ ...scan, total: event.target.value })}
              />
                <Input label="Printed taxable subtotal (₹)" type="number" min="0" step=".01"
                  value={scan.printedSubtotal ?? ''} onChange={(event) => setScan({ ...scan, printedSubtotal: event.target.value })} />
                <Input label="Printed GST total (₹)" type="number" min="0" step=".01"
                  value={scan.printedGst ?? ''} onChange={(event) => setScan({ ...scan, printedGst: event.target.value })} />
              </div>
              {scan.printedSubtotal && scan.printedGst && (
                <p className="text-sm text-slate-600">
                  From draft lines · Taxable {formatPaise(subtotal, true)} · GST {formatPaise(gst, true)}
                </p>
              )}
              {reconciliationError && (
                <p className="text-sm font-medium text-amber-800">
                  {reconciliationError}
                </p>
              )}
            </div>
          )}
          <div className="space-y-3 border-t border-slate-200 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">Medicines received</h3>
              <Button disabled={editingIndex !== null} variant="outline" onClick={() => startLine()}>
                <Plus className="size-4" />
                Add medicine line
              </Button>
            </div>
            {draftLines.length === 0 && (
              <p className="text-sm text-slate-500">
                Add a medicine, its batch and the shelf where it will be stored.
              </p>
            )}
            {draftLines.length > 0 && (
              <div className="overflow-x-auto">
                <table className="counter-grid">
                  <thead>
                    <tr>
                      {[
                        'Medicine / Shelf',
                        'Batch / Expiry',
                        'MRP / Sale',
                        'Rate',
                        'Paid + Free',
                        'Discount ₹',
                        'Taxable',
                        'GST',
                        'Amount',
                        'Actions',
                      ].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {draftLines.map((line, index) => {
                      const med = medMap.get(line.medicineId);
                      const amount = purchaseLineTotals(line);
                      function numeric(
                        key:
                          | 'paidPacks'
                          | 'freePacks'
                          | 'purchaseRatePaisePerPack'
                          | 'mrpPaisePerPack'
                          | 'saleRatePaisePerPack'
                          | 'discountPaise'
                          | 'gstPercent',
                        label: string,
                        scale = 1,
                      ) {
                        const value =
                          (line[key] ?? (key === 'saleRatePaisePerPack' ? line.mrpPaisePerPack : 0)) / scale;
                        return (
                          <input
                            type="number"
                            aria-label={label + ' row ' + (index + 1)}
                            disabled={editingIndex !== null}
                            min="0"
                            step={key === 'paidPacks' || key === 'freePacks' ? 1 : 0.01}
                            className="counter-input w-[4.8rem] px-1 py-1 text-right text-xs"
                            key={key + ':' + value}
                            defaultValue={value}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                            onBlur={(e) => {
                              const field = e.currentTarget;
                              const next = { ...line, [key]: Math.round(field.valueAsNumber * scale) };
                              if (
                                !field.value ||
                                !field.validity.valid ||
                                !Number.isSafeInteger(next[key]) ||
                                next.paidPacks + next.freePacks <= 0 ||
                                next.mrpPaisePerPack <= 0 ||
                                (next.saleRatePaisePerPack ?? next.mrpPaisePerPack) <= 0 ||
                                (next.saleRatePaisePerPack ?? 0) > next.mrpPaisePerPack ||
                                next.gstPercent > 100 ||
                                (next.discountPaise ?? 0) > next.paidPacks * next.purchaseRatePaisePerPack
                              ) {
                                field.value = String(value);
                                toast.error(
                                  'Invalid quantity, discount, GST or selling price. Previous value restored.',
                                );
                                return;
                              }
                              if (field.valueAsNumber !== value)
                                setDraftLines((lines) => lines.map((l, i) => (i === index ? next : l)));
                            }}
                          />
                        );
                      }
                      return (
                        <tr key={index} className={editingIndex === index ? 'bg-teal-50' : ''}>
                          <td>
                            <button
                              disabled={editingIndex !== null}
                              className="font-semibold text-teal-700"
                              onClick={() => startLine(index)}
                            >
                              {med?.brandName}
                            </button>
                            <small>
                              {line.sectionCode} · {line.unitsPerInvoicedPack} {med?.baseUnitLabel}/unit
                            </small>
                          </td>
                          <td>
                            {line.batchNumber}
                            <small>{line.expiryMonth || formatDate(line.expiryDate)}</small>
                          </td>
                          <td>
                            {numeric('mrpPaisePerPack', 'MRP', 100)}
                            <small>{numeric('saleRatePaisePerPack', 'Selling price', 100)}</small>
                          </td>
                          <td>{numeric('purchaseRatePaisePerPack', 'Rate', 100)}</td>
                          <td>
                            {numeric('paidPacks', 'Paid')} + {numeric('freePacks', 'Free')}
                            <small>{line.invoicedUnit}</small>
                          </td>
                          <td>{numeric('discountPaise', 'Discount ₹', 100)}</td>
                          <td>{formatPaise(amount.subtotal, true)}</td>
                          <td>
                            {numeric('gstPercent', 'GST %')}%<small>{formatPaise(amount.gst, true)}</small>
                          </td>
                          <td className="font-bold">{formatPaise(amount.subtotal + amount.gst, true)}</td>
                          <td>
                            <Button
                              disabled={editingIndex !== null}
                              size="sm"
                              variant="ghost"
                              onClick={() => startLine(index)}
                            >
                              Edit
                            </Button>
                            <Button
                              disabled={editingIndex !== null}
                              size="sm"
                              variant="ghost"
                              aria-label="Remove medicine line"
                              onClick={() => setDraftLines((lines) => lines.filter((_, i) => i !== index))}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {editingIndex !== null && !setup && (
              <div id="line-editor" className="scroll-mb-36">
                <div className="space-y-3 rounded-xl border border-teal-200 dark:border-teal-800/60 bg-teal-50/30 dark:bg-teal-950/30 p-3">
                  <div className="grid items-end gap-2 sm:grid-cols-[1fr_auto]">
                    <Input
                      label="Search medicines"
                      value={medicineQuery}
                      onChange={(event) => setMedicineQuery(event.target.value)}
                    />
                    <Button variant="outline" onClick={() => setSetup('medicine')}>
                      Add medicine
                    </Button>
                  </div>
                  {scannedLine && (
                    <p className="text-sm text-slate-600">
                      {[
                        scannedLine.packing && `Printed pack ${scannedLine.packing}`,
                        scannedLine.hsn && `HSN ${scannedLine.hsn}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}{' '}
                      Choose the matching medicine from your catalogue and assign a shelf.
                    </p>
                  )}
                  <label className="block space-y-1.5 text-xs font-semibold text-slate-600">
                    <span>Medicine</span>
                    <SelectDropdown
                      aria-label="Medicine"
                      value={lineMedId}
                      wrapperClassName="w-full"
                      onChange={(val) => {
                        setLineMedId(val);
                        setInvoiceUnit('pack');
                      }}
                      options={[
                        { value: '', label: 'Select medicine' },
                        ...matchingMedicines.map((med) => ({
                          value: med.id,
                          label: `${med.brandName} ${med.strength} · ${med.unitsPerPack} per ${med.packUnitLabel}`,
                        })),
                      ]}
                    />
                  </label>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Input
                      label="Batch number"
                      value={batch}
                      onChange={(event) => setBatch(event.target.value)}
                    />
                    <label className="block space-y-1.5 text-xs font-semibold text-slate-600">
                      <span>Supplier billed by</span>
                      <SelectDropdown
                        aria-label="Supplier billed by"
                        value={invoiceUnit}
                        wrapperClassName="w-full"
                        onChange={(val) => setInvoiceUnit(val === 'box' ? 'box' : 'pack')}
                        options={[
                          { value: 'pack', label: medicine?.packUnitLabel ?? 'Pack' },
                          ...((medicine?.stripsPerBox ?? 1) > 1
                            ? [{ value: 'box', label: `Box (${medicine?.stripsPerBox} packs)` }]
                            : []),
                        ]}
                      />
                    </label>
                    <Input
                      label={monthExpiry ? 'Expiry month' : 'Expiry date'}
                      type={monthExpiry ? 'month' : 'date'}
                      value={expiry}
                      onChange={(event) => setExpiry(event.target.value)}
                    />
                    <Input
                      label="Manufacturing date (optional)"
                      type="date"
                      value={manufacture}
                      onChange={(event) => setManufacture(event.target.value)}
                    />
                    <label className="flex items-center gap-2 text-sm text-slate-700">
                      <input
                        type="checkbox"
                        checked={monthExpiry}
                        onChange={(event) => {
                          setMonthExpiry(event.target.checked);
                          setExpiry('');
                        }}
                      />{' '}
                      Pack shows only month and year
                    </label>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
                    <Input
                      label="Purchase rate (₹ per billed unit)"
                      type="number"
                      min="0"
                      step=".01"
                      value={rate}
                      onChange={(event) => setRate(event.target.value)}
                    />
                    <Input
                      label="Printed MRP (₹ per pack)"
                      type="number"
                      min="0"
                      step=".01"
                      value={mrp}
                      onChange={(event) => setMrp(event.target.value)}
                    />
                    <div className="space-y-1">
                      <Input
                        label="Selling price (₹ per pack)"
                        type="number"
                        min="0"
                        step=".01"
                        value={saleRate}
                        onChange={(event) => setSaleRate(event.target.value)}
                      />
                      {scannedLine && Number(mrp) > 0 && (
                        <button
                          type="button"
                          className="cursor-pointer text-sm font-semibold text-teal-700"
                          onClick={() => setSaleRate(mrp)}
                        >
                          Use printed MRP
                        </button>
                      )}
                    </div>
                    <div>
                      <Input
                        label={percent ? 'Discount (%)' : 'Discount (₹)'}
                        type="number"
                        min="0"
                        step=".01"
                        value={purchaseDiscount}
                        onChange={(event) => setPurchaseDiscount(event.target.value)}
                      />
                      <button
                        className="text-xs text-teal-700"
                        onClick={() => {
                          setPercent(!percent);
                          setPurchaseDiscount('');
                        }}
                      >
                        Use {percent ? '₹' : '%'}
                      </button>
                    </div>
                    <Input
                      label="Invoice GST (%)"
                      type="number"
                      min="0"
                      max="100"
                      step=".01"
                      placeholder={medicine ? String(medicine.gstPercent) : undefined}
                      value={purchaseGst}
                      onChange={(event) => setPurchaseGst(event.target.value)}
                    />
                  </div>
                  {(scannedLine || packMismatch) && (
                    <div className="space-y-2">
                      {packMismatch && (
                        <p role="alert" className="text-sm text-amber-800">
                          The invoice pack contains {expectedUnits} units. The selected billed unit contains {units}.
                        </p>
                      )}
                      {scannedLine && !purchaseDiscount.trim() && (
                        <p className="text-sm text-amber-800">Enter the printed discount or enter zero if none applies.</p>
                      )}
                      {scannedLine && (
                        <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                          <input
                            type="checkbox"
                            checked={batchAndPackChecked === batchPackSignature}
                            disabled={packMismatch}
                            onChange={(event) => setBatchAndPackChecked(event.target.checked ? batchPackSignature : '')}
                          />
                          I checked the batch code and pack size against the bill or package.
                        </label>
                      )}
                    </div>
                  )}
                  <div className="space-y-3 border-t border-slate-200 pt-3">
                    <h4 className="font-semibold">Shelf placement</h4>
                    {placements.map((placement, index) => (
                      <div
                        key={index}
                        className="grid gap-2 rounded-xl bg-slate-50 p-3 sm:grid-cols-[2fr_1fr_1fr]"
                      >
                        <label className="block space-y-1.5 text-xs font-semibold text-slate-600">
                          <span>Rack section</span>
                          <SelectDropdown
                            aria-label={`Rack section ${index + 1}`}
                            value={placement.sectionCode}
                            wrapperClassName="w-full"
                            onChange={(val) => updatePlacement(index, { sectionCode: val })}
                            options={[
                              { value: '', label: 'Select shelf section' },
                              ...sections
                                .filter((section) => section.code !== REVIEW_SECTION)
                                .map((section) => ({
                                  value: section.code,
                                  label: `${section.code} · ${section.label}`,
                                })),
                            ]}
                          />
                        </label>
                        <Input
                          label="Paid quantity"
                          type="number"
                          min="0"
                          value={placement.paid}
                          onChange={(event) => updatePlacement(index, { paid: event.target.value })}
                        />
                        <Input
                          label="Free quantity"
                          type="number"
                          min="0"
                          value={placement.free}
                          onChange={(event) => updatePlacement(index, { free: event.target.value })}
                        />
                        <button
                          type="button"
                          className="cursor-pointer text-left text-sm font-semibold text-teal-700"
                          onClick={() => {
                            setRackForPlacement(index);
                            setSetup('rack');
                          }}
                        >
                          Create rack
                        </button>
                        {placements.length > 1 && (
                          <button
                            type="button"
                            className="cursor-pointer text-left text-sm text-red-700"
                            onClick={() => setPlacements((items) => items.filter((_, i) => i !== index))}
                          >
                            Remove placement
                          </button>
                        )}
                      </div>
                    ))}
                    <Button
                      variant="outline"
                      onClick={() =>
                        setPlacements((items) => [...items, { sectionCode: '', paid: '1', free: '0' }])
                      }
                    >
                      Add another shelf
                    </Button>
                    {medicine && (
                      <p className="text-sm text-slate-600">
                        This line adds {receivedQuantity * units} {medicine.baseUnitLabel}(s) to stock.
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <span className="mr-auto text-sm">
                      Taxable {formatPaise(taxable, true)} · GST {formatPaise(previewTax, true)} · Total{' '}
                      {formatPaise(taxable + previewTax, true)}
                    </span>
                    <Button variant="outline" onClick={() => setEditingIndex(null)}>
                      Cancel
                    </Button>
                    <Button onClick={saveLine}>Save line</Button>
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className="sticky bottom-16 md:bottom-0 z-10 bg-white p-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
            <div>
              <p className="text-sm text-slate-600">
                {draftLines.length} lines · {paidCount} paid +{' '}
                {draftLines.reduce((n, l) => n + l.freePacks, 0)} free · Line subtotal {formatPaise(subtotal)} ·
                GST {formatPaise(gst)}
              </p>
              <p className="text-lg font-bold text-teal-800">Invoice total {formatPaise(total)}</p>
            </div>
            {(scan || roundOff) && (
              <Input
                label="Round-off amount (₹, signed)"
                type="number"
                step="0.01"
                value={roundOff}
                onChange={(event) => setRoundOff(event.target.value)}
              />
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={editingIndex !== null}
                onClick={async () => {
                  try { await autosave(draft); } catch { return; }
                  setShowForm(false);
                  setParams({});
                }}
              >
                Save draft
              </Button>
              <Button
                disabled={
                  editingIndex !== null ||
                  (terms === 'Credit' && (!due || due < invoiceDate)) ||
                  !draftLines.length ||
                  Boolean(scan?.lines.length) ||
                  Boolean(reconciliationError)
                }
                onClick={confirmReceipt}
              >
                <Save className="size-4" />
                Confirm receipt
              </Button>
            </div>
          </div>
        </Card>
      )}
      <section className="space-y-2" aria-label="Purchase history">
        <h3 className="font-semibold">Purchase history</h3>
        <input
          className="counter-input w-full sm:max-w-sm"
          type="search"
          aria-label="Search purchase history"
          placeholder="Supplier or invoice number"
          value={history}
          onChange={(e) => setHistory(e.target.value)}
        />
        {!filteredPurchases.length && <p className="text-sm text-slate-500">No purchases found</p>}
        <ul className="space-y-2">
          {filteredPurchases.map((purchase) => (
            <li key={purchase.id}>
              <Card className="overflow-hidden">
                <Link
                  to={`/purchases/${encodeURIComponent(purchase.id)}`}
                  className="flex w-full flex-wrap items-center justify-between gap-2 p-4 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-teal-700"
                >
                  <span>
                    <strong>
                      {purchase.invoiceNumber} · {purchase.supplierName}
                    </strong>
                    <span className="block text-sm text-slate-500">
                      {purchase.terms==='credit' ? 'Credit'+(purchase.dueDate?' · Due '+formatDate(purchase.dueDate):'') : 'Cash'}{' '}
                      {formatDate(purchase.invoiceDate)} · {purchase.items.length} placement(s)
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    {!purchase.isReturned && !!purchase.returns?.length && <StatusBadge label="Partial return" tone="warning" compact />}
              {purchase.isReturned && <StatusBadge label="Returned" tone="danger" compact />}
                    <span className="font-semibold">{formatPaise(purchase.totalPaise)}</span>
                    <ArrowRight className="size-4 text-teal-700 shrink-0" aria-hidden="true" />
                  </span>
                </Link>
              </Card>
            </li>
          ))}
        </ul>
      </section>
      <ModalDialog
        open={scanOpen}
        onClose={closeScanner}
        title={rescanIndex === null ? 'Scan purchase bill' : 'Rescan one medicine'}
        maxWidth="max-w-3xl"
      >
        {scanOpen && <PurchaseBillScan onReview={loadScannedBill}
          rowTarget={rescanIndex === null ? undefined : scan?.lines[rescanIndex]?.description || 'row ' + (rescanIndex + 1)}
          original={rescanIndex === null ? null : originalBill} />}
      </ModalDialog>
      <ModalDialog
        open={setup !== null}
        onClose={() => setSetup(null)}
        title={setup ? setupTitles[setup] : ''}
        maxWidth="max-w-xl"
      >
        {setup === 'medicine' && (
          <MedicineForm
            scanned={scannedLine}
            onCancel={() => setSetup(null)}
            onSave={(med) => {
              setLineMedId(med.id);
              setMedicineQuery(med.brandName);
              setInvoiceUnit('pack');
              setSetup(null);
            }}
          />
        )}
        {setup === 'supplier' && (
          <CreateSupplierForm
            name={scan?.supplier}
            onCancel={() => setSetup(null)}
            onSave={(supplier) => {
              setSupplierId(supplier.id);
              setSetup(null);
            }}
          />
        )}
        {setup === 'rack' && (
          <CreateRackForm
            onCancel={() => setSetup(null)}
            onSave={(rack) => {
              if (rackForPlacement !== null)
                updatePlacement(rackForPlacement, { sectionCode: `${rack.code}-01-01` });
              setSetup(null);
            }}
          />
        )}
      </ModalDialog>

      <ModalDialog
        open={confirmDiscardOpen}
        onClose={() => setConfirmDiscardOpen(false)}
        title="Discard scanned purchase?"
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-sm text-[#64748B]">
            This will discard the scanned purchase and all saved draft lines. This cannot be undone.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmDiscardOpen(false)}>
              Keep editing
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                try { await autosave(null); } catch { return; }
                setConfirmDiscardOpen(false);
                setDraftLines([]);
                setScan(null);
                setScanPhoto(''); setOriginalBill(null);
                setSupplierId('');
                setInvoiceNo('');
                setInvoiceDate(today());
                setRoundOff('');
                setTerms('Cash');
                setDue('');
                setShowForm(false);
                setParams({});
              }}
            >
              Discard purchase
            </Button>
          </div>
        </div>
      </ModalDialog>

      <ModalDialog
        open={excludeRowTarget !== null}
        onClose={() => setExcludeRowTarget(null)}
        title="Exclude scanned row"
        maxWidth="max-w-md"
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const reason = excludeReason.trim();
            if (!reason || !excludeRowTarget || !scan) return;
            setScan({
              ...scan,
              lines: scan.lines.filter((_, i) => i !== excludeRowTarget.index),
              excludedLines: [
                ...(scan.excludedLines ?? []),
                { line: excludeRowTarget.row, reason },
              ],
            });
            setExcludeRowTarget(null);
            setExcludeReason('');
          }}
        >
          <Input
            label="Why is this row not part of the stock receipt? *"
            placeholder="e.g., Header, discount summary, or non-stock charge"
            value={excludeReason}
            onChange={(event) => setExcludeReason(event.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setExcludeRowTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!excludeReason.trim()}>
              Exclude row
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
