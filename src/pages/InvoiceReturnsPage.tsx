import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, RotateCcw } from 'lucide-react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Button, Card, Input, SectionHeader, SelectDropdown, StatusBadge } from '@/components/ui/Primitives';
import { REVIEW_SECTION } from '@/services/pharmacySelectors';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { PurchaseInvoice, SaleInvoice, StockMovement, ReturnSelection } from '@/types/pharmacy';
import { previewReturn, remainingLines } from '../../server/src/returnMath.ts';
import { formatPaise, formatDate, formatDateTime } from '@/utils/formatters';
import { medicineStockLink } from '@/utils/stockLinks';

const linkClass = 'text-sm font-semibold text-teal-700 hover:underline';

type ReturnInvoice = SaleInvoice | PurchaseInvoice;

function partyName(invoice: ReturnInvoice) {
  return 'customerName' in invoice ? invoice.customerName : invoice.supplierName;
}

function matchesInvoice(invoice: ReturnInvoice, search: string) {
  return invoice.invoiceNumber.toLowerCase().includes(search) || partyName(invoice).toLowerCase().includes(search);
}

function invoiceDate(invoice: ReturnInvoice) {
  return 'createdAt' in invoice ? formatDateTime(invoice.createdAt) : formatDate(invoice.invoiceDate);
}

function InvoiceReturn({ type }: { type: 'sales' | 'purchases' }) {
  const basePath = `/${type}`;
  const [params, setParams] = useSearchParams();
  const snapshot = usePharmacyStore((state) => state.snapshot);
  const returnSale = usePharmacyStore((state) => state.returnSaleInvoice);
  const returnPurchase = usePharmacyStore((state) => state.returnPurchaseInvoice);
  const [query, setQuery] = useState('');
  const isSale = type === 'sales';
  const title = isSale ? 'Sales Returns' : 'Purchase Returns';
  const supportsPartial = snapshot.invoiceReturns === 2;
  const returnType = isSale ? 'saleReturn' : 'purchaseReturn';
  const stockEffect = isSale
    ? `Returned units go to review shelf ${REVIEW_SECTION} for inspection. Batches already sent to the supplier stay blocked from resale.`
    : 'Selected quantities, including free packs, must be available at their original receiving shelves.';
  const invoices: ReturnInvoice[] = snapshot[type];
  const invoice = invoices.find((item) => item.id === params.get('invoice'));
  const search = query.trim().toLowerCase();
  const available = invoices.filter((item) => !item.isReturned && matchesInvoice(item, search));

  function updateSearch(value: string) {
    setQuery(value);
    // Clear the selection and unmount its confirmation when it leaves the results.
    if (invoice && !matchesInvoice(invoice, value.trim().toLowerCase())) {
      setParams({}, { replace: true });
    }
  }

  // A reference-only movement can be linked when its invoice number is unambiguous.
  const invoiceNumberCounts = new Map<string, number>();
  for (const item of invoices) {
    invoiceNumberCounts.set(item.invoiceNumber, (invoiceNumberCounts.get(item.invoiceNumber) ?? 0) + 1);
  }
  const movementsByInvoice = new Map<string, StockMovement[]>();
  const legacyInvoices = new Map(invoices.filter((item) =>
    item.isReturned && invoiceNumberCounts.get(item.invoiceNumber) === 1,
  ).map((item) => [item.invoiceNumber, item]));
  for (const movement of snapshot.movements) {
    if (movement.type !== returnType) continue;
    let invoiceId = movement.invoiceId;
    if (!invoiceId) {
      const legacyInvoice = legacyInvoices.get(movement.referenceId);
      if (!legacyInvoice?.items.some((item) =>
        item.medicineId === movement.medicineId && item.batchId === movement.batchId,
      )) continue;
      invoiceId = legacyInvoice.id;
    }
    const movements = movementsByInvoice.get(invoiceId) ?? [];
    movements.push(movement);
    movementsByInvoice.set(invoiceId, movements);
  }

  const completed = invoices.filter((item) => item.isReturned || item.returns?.length).map((item) => {
    const movements = movementsByInvoice.get(item.id) ?? [];
    const returnedAt = movements.reduce((latest, movement) =>
      movement.createdAt > latest ? movement.createdAt : latest, '');
    return { invoice: item, returnedAt: item.returns?.at(-1)?.createdAt ?? returnedAt };
  }).sort((first, second) => second.returnedAt.localeCompare(first.returnedAt));

  async function saveReturn(invoiceId: string, reason: string, lines: ReturnSelection[], expected: number) {
    const post = isSale ? returnSale : returnPurchase;
    if (supportsPartial) await post(invoiceId, reason, lines, expected);
    else if (expected === 0) await post(invoiceId, reason);
    else throw Error('This invoice needs the updated returns service.');
  }

  const returnLink = (invoiceId: string) => `${basePath}/returns?${new URLSearchParams({ invoice: invoiceId })}#return-details`;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <Link className={`inline-flex items-center gap-1 ${linkClass}`} to={basePath}>
        <ArrowLeft className="size-4" aria-hidden="true" /> Back to {type}
      </Link>
      <SectionHeader title={title} subtitle={supportsPartial
        ? 'Return the remaining invoice or choose individual quantities. Set untouched lines to zero.'
        : 'This server supports whole invoices only. A return reverses every line on the original invoice.'} />
      <Card className="space-y-3 p-4 sm:p-5">
        <h3 className="font-bold">Find an invoice to return</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label={isSale ? 'Invoice number or customer' : 'Invoice number or supplier'} type="search"
            value={query} onChange={(event) => updateSearch(event.target.value)} />
          <label className="block space-y-1.5">
            <span className="block text-xs font-semibold text-slate-600">Original invoice</span>
            <SelectDropdown
              aria-label="Original invoice"
              value={available.some((item) => item.id === invoice?.id) ? (invoice?.id ?? '') : ''}
              onChange={(val) => setParams(val ? { invoice: val } : {})}
              wrapperClassName="w-full"
              options={[
                {
                  value: '',
                  label: available.length ? 'Select an invoice' : 'No eligible invoices found',
                },
                ...available.map((item) => ({
                  value: item.id,
                  label: `${item.invoiceNumber} · ${partyName(item)} · ${invoiceDate(item)}`,
                })),
              ]}
            />
          </label>
        </div>
        {params.has('invoice') && !invoice && <p role="status" className="text-sm text-slate-600">
          Invoice not found. Choose an original invoice or try a different search.
        </p>}
      </Card>

      {invoice && (invoice.isReturned || matchesInvoice(invoice, search)) && (
        <ReturnDetails
          supportsPartial={supportsPartial}
          key={[invoice.id, invoice.returns?.length ?? 0, supportsPartial].join(':')}
          invoice={invoice}
          invoiceLink={`${basePath}/${encodeURIComponent(invoice.id)}`}
          stockEffect={stockEffect}
          movements={movementsByInvoice.get(invoice.id) ?? []}
          medicineIds={new Set(snapshot.medicines.map((medicine) => medicine.id))}
          onReturn={saveReturn}
        />
      )}

      <Card className="overflow-hidden">
        <h3 className="border-b border-slate-200 bg-slate-50 px-4 py-3 font-bold">Return history</h3>
        {completed.length === 0 && <p className="p-4 text-sm text-slate-600">No returns recorded yet.</p>}
        <ul className="divide-y divide-slate-200">
          {completed.map(({ invoice: item, returnedAt }) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
              <div className="min-w-0">
                <div className="font-bold">{item.invoiceNumber} · {partyName(item)} · {item.isReturned ? "Returned" : "Partial return"}</div>
                {returnedAt && <time dateTime={returnedAt} className="text-xs text-slate-600">
                  {formatDateTime(returnedAt)}
                </time>}
                <p className="wrap-break-word text-slate-600">{item.returnReason || 'No reason recorded'}</p>
              </div>
              <Link className={linkClass} to={returnLink(item.id)}
                aria-label={`View return for ${item.invoiceNumber}`}>View return</Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function ReturnDetails({ supportsPartial, invoice, invoiceLink, stockEffect, movements, medicineIds, onReturn }: {
  invoice: ReturnInvoice;
  invoiceLink: string;
  supportsPartial: boolean;
  stockEffect: string;
  movements: StockMovement[];
  medicineIds: Set<string>;
  onReturn: (invoiceId: string, reason: string, lines: ReturnSelection[], expected: number) => Promise<void>;
}) {
  const { hash, key: locationKey } = useLocation();
  const detailsHeading = useRef<HTMLHeadingElement>(null);
  const remaining = remainingLines(invoice);
  const [quantities, setQuantities] = useState(() => remaining);
  const chosen = quantities.filter(q => q.quantity !== 0 || q.freePacks !== 0);
  const method = 'paymentMethod' in invoice ? invoice.paymentMethod : invoice.terms ?? 'cash';
  const settlement = method === 'credit'
    ? ('paymentMethod' in invoice ? 'Customer credit adjustment' : 'Supplier credit adjustment')
    : method.toUpperCase() + ('paymentMethod' in invoice ? ' refund due to customer' : ' refund from supplier');
  let preview: ReturnType<typeof previewReturn> | undefined;
  let quantityError = '';
  if (!invoice.isReturned) {
    try { preview = previewReturn(invoice, chosen); }
    catch (e) { quantityError = e instanceof Error ? e.message : 'Check return quantities.'; }
  }
  function changeQuantity(index: number, key: 'quantity' | 'freePacks', value: string) {
    setQuantities(old => old.map((q,i) => i === index ? { ...q, [key]: value === '' ? NaN : Number(value) } : q));
    setError('');
  }
  const [reason, setReason] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Match the server's normalization before checking its 250-character limit.
  const normalizedReason = reason.normalize('NFKC').trim();
  const reasonError = normalizedReason.length > 250
    ? 'Return reason must be 250 characters or fewer.'
    : normalizedReason.includes('\0') ? 'Remove invalid characters from the return reason.' : '';
  const validReason = normalizedReason.length > 0 && !reasonError;
  const incompatible = !supportsPartial && !!invoice.returns?.length;
  const canReturn = !invoice.isReturned && invoice.items.length > 0 && !incompatible;

  useEffect(() => {
    if (hash === '#return-details') detailsHeading.current?.focus();
  }, [hash, locationKey]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canReturn || !validReason || saving || !preview) return;
    setError('');
    if (!reviewing) {
      setReviewing(true);
      return;
    }
    setSaving(true);
    try {
      await onReturn(invoice.id, normalizedReason, chosen, invoice.returns?.length ?? 0);
      toast.success(`Return recorded for ${invoice.invoiceNumber}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The return could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="return-details" ref={detailsHeading} tabIndex={-1} className="scroll-mt-20 text-lg font-bold">
              {invoice.invoiceNumber}
            </h3>
            {!invoice.isReturned && !!invoice.returns?.length && <StatusBadge label="Partial return" tone="warning" compact />}
            {invoice.isReturned && <StatusBadge label="Returned" tone="success" compact />}
          </div>
          <p className="text-sm text-slate-600">{partyName(invoice)} · {invoiceDate(invoice)}</p>
        </div>
        <Link className={linkClass} to={invoiceLink}>Open original invoice</Link>
      </div>
      {supportsPartial && canReturn && !reviewing && <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => setQuantities(remaining)}>All remaining</Button>
        <Button type="button" variant="outline" onClick={() => setQuantities(remaining.map(q => ({...q, quantity: 0, freePacks: 0})))}>Clear quantities</Button>
      </div>}
      <ul className="divide-y divide-slate-200 border-y border-slate-200">
        {invoice.items.map((item, index) => {
          const isSale = 'baseUnitsDeducted' in item;
          const movement = movements.find((entry) =>
            entry.medicineId === item.medicineId && entry.batchId === item.batchId &&
            entry.sectionCode === (isSale ? REVIEW_SECTION : item.sectionCode),
          );
          return (
            <li key={index} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
              <div>
                <div className="font-bold">{item.medicineName} · Batch {item.batchNumber}</div>
                <div className="text-slate-600">
                  {isSale
                    ? `${item.quantity} ${item.unitLabel} (${item.baseUnitsDeducted} base units)`
                    : `${item.paidPacks} paid + ${item.freePacks} free ${item.invoicedUnit ?? 'pack'} (${item.totalBaseUnits} base units)`}
                </div>
                <div className="text-slate-600">
                  {isSale
                    ? `Sold from ${item.sectionCode} · Review shelf ${REVIEW_SECTION}`
                    : `Original receiving shelf ${item.sectionCode}`}
                </div>
              </div>
              {supportsPartial && canReturn && <div className="flex flex-wrap gap-3">
                {(['quantity','freePacks'] as const).map(key => {
                  const limit = remaining[index][key];
                  if (!limit) return null;
                  const unit = isSale ? 'base units' : key === 'freePacks' ? 'free packs' : 'paid packs';
                  return <div key={key} className="w-44">
                    <Input type="number" min={0} max={limit} step={1} readOnly={reviewing}
                      label={`Line ${index+1} · ${unit} (max ${limit})`}
                      value={Number.isNaN(quantities[index][key]) ? '' : quantities[index][key]}
                      onChange={e => changeQuantity(index, key, e.target.value)} />
                  </div>;
                })}
                {!remaining[index].quantity && !remaining[index].freePacks && <span>Fully returned</span>}
              </div>}
              {movement && medicineIds.has(item.medicineId) && <Link
                className={linkClass}
                to={medicineStockLink(item.medicineId, {
                  view: 'movements', invoice: invoice.id, batch: item.batchId, type: movement.type,
                })}
                aria-label={`View Stock movements for ${item.medicineName}, batch ${item.batchNumber}`}
              >
                View Stock movements
              </Link>}
            </li>
          );
        })}
      </ul>
      {invoice.returns?.map(entry => <div key={entry.id} className="rounded-lg bg-slate-50 p-3 text-sm space-y-1 wrap-break-word">
        <strong>{formatDateTime(entry.createdAt)} · {formatPaise(entry.amountPaise,true)} · {entry.method.toUpperCase()}</strong>
        <p>{entry.actorName} · {entry.reason}</p>
        {entry.lines.map(line => <p key={line.lineIndex}>
          Line {line.lineIndex+1} · {invoice.items[line.lineIndex].medicineName} · {line.baseUnits} base units
          {line.freePacks > 0 ? ' (includes ' + line.freePacks + ' free packs)' : ''} · {formatPaise(line.amountPaise,true)}
        </p>)}
        <p>GST {formatPaise(entry.gstPaise,true)}{entry.variancePaise ? ' · Cost variance ' + formatPaise(entry.variancePaise,true) : ''}</p>
      </div>)}
      {invoice.isReturned && !invoice.returns?.length && <p className="wrap-break-word text-sm text-slate-700">
        <strong>Return reason</strong> · {invoice.returnReason || 'No reason recorded'}
      </p>}
      {!invoice.isReturned && !canReturn && <p className="text-sm text-slate-600">{incompatible ? 'This invoice needs the updated returns service.' : 'This invoice has no items to return.'}</p>}
      {canReturn && (
        <form onSubmit={submit} className="space-y-3">
          <p className="text-sm text-slate-600">{stockEffect}</p>
          {quantityError && <p role="alert" className="text-sm text-red-700">{quantityError}</p>}
          {preview && <div className="rounded-lg bg-teal-50 p-3 text-sm">
            <strong>{settlement} · {formatPaise(preview.amountPaise,true)}</strong>
            <p>{!supportsPartial ? 'Entire invoice' : preview.complete ? 'All remaining quantities' : 'Partial return'} · GST {formatPaise(preview.gstPaise,true)}</p>
            {method !== 'credit' && <p>Record only after arranging the refund. MedStock does not transfer funds.</p>}
          </div>}
          <Input label="Return reason" required readOnly={reviewing} value={reason}
            aria-invalid={!!reasonError} aria-describedby={reasonError ? 'return-reason-error' : undefined}
            onChange={(event) => setReason(event.target.value)} />
          {reasonError && <p id="return-reason-error" role="alert" className="text-sm text-red-700">
            {reasonError}
          </p>}
          {reviewing && <p role="status" className="text-sm font-semibold text-slate-800">
            {supportsPartial ? 'Confirm the selected quantities on invoice' : 'Confirm the full reversal of invoice'} {invoice.invoiceNumber}.
          </p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="flex flex-wrap gap-2">
            {reviewing && <Button type="button" variant="outline" disabled={saving} onClick={() => {
              setReviewing(false);
              setError('');
            }}>Edit return</Button>}
            <Button type="submit" variant={reviewing ? 'danger' : 'primary'} disabled={!validReason || saving || !preview}>
              <RotateCcw className="size-4" aria-hidden="true" />
              {saving ? 'Saving return…' : reviewing ? 'Confirm return' : 'Review return'}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

export function SalesReturnsPage() {
  return <InvoiceReturn type="sales" />;
}

export function PurchaseReturnsPage() {
  return <InvoiceReturn type="purchases" />;
}
