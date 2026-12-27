import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ClipboardPlus, RotateCcw } from 'lucide-react';
import { Card, EmptyState, StatusBadge } from '@/components/ui/Primitives';
import { REVIEW_SECTION } from '@/services/pharmacySelectors';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { formatDate, formatExpiryDate, formatPaise, isBatchExpired } from '@/utils/formatters';
import { medicineStockLink } from '@/utils/stockLinks';

export function PurchaseDetailPage() {
  const { purchaseId } = useParams();
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const [now] = useState(() => new Date());

  const purchase = snapshot.purchases.find((p) => p.id === purchaseId);

  if (!purchase) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Link
          className="inline-flex items-center gap-1 text-sm font-semibold text-teal-700 hover:underline"
          to="/purchases"
        >
          <ArrowLeft className="size-4" /> Back to purchases
        </Link>
        <EmptyState
          icon={ClipboardPlus}
          title="Purchase invoice not found"
          description="Choose a purchase from Purchase History."
        />
      </div>
    );
  }

  const totalUnitsReceived = purchase.items.reduce((sum, item) => sum + item.totalBaseUnits, 0);
  const reconciliation = purchase.reconciliation;
  const calculated = purchase.items.reduce(({ subtotal, gst }, item) => {
    const taxable = item.paidPacks * item.purchaseRatePaisePerPack - (item.discountPaise ?? 0);
    return { subtotal: subtotal + taxable, gst: gst + item.lineTotalPaise - taxable };
  }, { subtotal: 0, gst: 0 });
  const medMap = new Map(snapshot.medicines.map((m) => [m.id, m]));
  const batchMap = new Map(snapshot.batches.map((b) => [b.id, b]));

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Link
        className="inline-flex items-center gap-1 text-sm font-semibold text-teal-700 hover:underline"
        to="/purchases"
      >
        <ArrowLeft className="size-4" /> Back to purchases
      </Link>

      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-[#172B36]">{purchase.invoiceNumber}</h2>
              <span className="text-xs text-slate-600">
                {purchase.terms==='credit' ? 'Credit'+(purchase.dueDate?' · Due '+formatDate(purchase.dueDate):'') : 'Cash'}
              </span>
              {!purchase.isReturned && !!purchase.returns?.length && <StatusBadge label="Partial return" tone="warning" compact />}
              {purchase.isReturned && <StatusBadge label="Returned" tone="danger" compact />}
            </div>
            <p className="text-sm text-[#64748B]">
              Supplier: <strong className="text-[#172B36]">{purchase.supplierName}</strong> ·{' '}
              {formatDate(purchase.invoiceDate)}
            </p>
            {purchase.isReturned && purchase.returnReason && (
              <p className="text-xs text-[#DC2626]">Return reason: {purchase.returnReason}</p>
            )}
          </div>
          <div className="text-left sm:text-right">
            <div className="text-xs text-[#64748B]">Invoice Total</div>
            <div className="text-2xl font-bold text-[#0F766E]">{formatPaise(purchase.totalPaise, true)}</div>
          </div>
        </div>

        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-[#E2E8F0] pt-3 text-sm">
          <div>
            <dt className="text-xs text-[#64748B]">Subtotal</dt>
            <dd className="font-semibold text-[#172B36]">{formatPaise(purchase.subtotalPaise, true)}</dd>
          </div>
          <div>
            <dt className="text-xs text-[#64748B]">GST</dt>
            <dd className="font-semibold text-[#172B36]">{formatPaise(purchase.gstPaise, true)}</dd>
          </div>
          {!!purchase.roundOffPaise && (
            <div>
              <dt className="text-xs text-[#64748B]">Round-off</dt>
              <dd className="font-semibold text-[#172B36]">{formatPaise(purchase.roundOffPaise, true)}</dd>
            </div>
          )}
          <div>
            <dt className="text-xs text-[#64748B]">Total Received</dt>
            <dd className="font-semibold text-[#172B36]">{totalUnitsReceived} base units</dd>
          </div>
          <div>
            <dt className="text-xs text-[#64748B]">Placements</dt>
            <dd className="font-semibold text-[#172B36]">{purchase.items.length}</dd>
          </div>
        </dl>
        {reconciliation?.printedSubtotalPaise !== undefined && (
          <p className="text-sm text-slate-600">
            The invoice uses the supplier’s printed subtotal and GST. The line calculation was
            {' '}{formatPaise(calculated.subtotal, true)} taxable and {formatPaise(calculated.gst, true)} GST.
          </p>
        )}
        {!!reconciliation?.excludedRows?.length && (
          <details className="text-sm text-slate-600">
            <summary className="cursor-pointer font-medium">Excluded scan rows</summary>
            <ul className="ml-4 mt-2 list-disc space-y-1">
              {reconciliation.excludedRows.map((row, index) => (
                <li key={index}>{[row.description || 'Unreadable row', row.batch, row.reason].filter(Boolean).join(' · ')}</li>
              ))}
            </ul>
          </details>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3">
          <Link
            className="text-sm font-semibold text-teal-700 hover:underline"
            to={`/inventory?view=movements&invoice=${encodeURIComponent(purchase.id)}`}
          >
            View stock movements
          </Link>
          <Link
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-700 hover:underline"
            to={`/purchases/returns?invoice=${encodeURIComponent(purchase.id)}#return-details`}
          >
            <RotateCcw className="size-4" />{' '}
            {purchase.isReturned ? 'View purchase return' : 'Return purchase'}
          </Link>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC]">
          <h3 className="text-sm font-bold text-[#172B36]">Received Items ({purchase.items.length})</h3>
        </div>
        <ul className="divide-y divide-[#E2E8F0]">
          {purchase.items.map((item, index) => {
            const med = medMap.get(item.medicineId);
            const unitLabel = med?.baseUnitLabel ?? 'unit';
            const packLabel = item.invoicedUnit ?? med?.packUnitLabel ?? 'pack';
            const totalPacks = item.paidPacks + item.freePacks;
            const batch = batchMap.get(item.batchId);
            const batchLocs = snapshot.locations.filter(
              (l) => l.batchId === item.batchId && l.quantityBaseUnits > 0,
            );
            const currentQty = batchLocs.reduce((sum, l) => sum + l.quantityBaseUnits, 0);
            const shelfSummary = batchLocs
              .map(
                (l) =>
                  `${l.sectionCode}: ${l.quantityBaseUnits}${l.sectionCode === REVIEW_SECTION ? ' (review)' : ''}`,
              )
              .join(', ');
            const batchStatus = batch?.returnedToSupplier
              ? 'Returned'
              : batch && isBatchExpired(batch, now)
                ? 'Expired'
                : batch?.isQuarantined
                  ? 'Quarantined'
                  : null;

            return (
              <li key={index} className="p-4 flex flex-wrap items-start justify-between gap-3 text-sm">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[#172B36]">
                      {item.medicineName} · Batch {item.batchNumber}
                    </span>
                    {batchStatus && <StatusBadge label={batchStatus} tone="danger" compact />}
                  </div>
                  <div className="text-xs font-medium text-[#172B36]">
                    Received: {totalPacks} {packLabel}(s) ({item.paidPacks} paid + {item.freePacks} free) ={' '}
                    <strong>
                      {item.totalBaseUnits} {unitLabel}(s)
                    </strong>{' '}
                    · Placed on {item.sectionCode}
                  </div>
                  <div className="text-xs text-[#64748B]">
                    Current batch stock:{' '}
                    <strong className={currentQty > 0 ? 'text-[#0F766E]' : 'text-[#64748B]'}>
                      {currentQty} {unitLabel}(s)
                    </strong>
                    {shelfSummary ? ` (${shelfSummary})` : ' (none on shelves)'}
                  </div>
                  <div className="text-xs text-[#64748B]">
                    Exp {formatExpiryDate(item.expiryDate, item.expiryMonth)}
                    {item.manufactureDate && ` · Mfg ${formatDate(item.manufactureDate)}`}
                    {' · '}Rate {formatPaise(item.purchaseRatePaisePerPack, true)} · MRP{' '}
                    {formatPaise(item.mrpPaisePerPack, true)} · GST {item.gstPercent}%
                    {!!item.discountPaise && ` · Discount ${formatPaise(item.discountPaise, true)}`}
                  </div>
                  <Link
                    className="inline-block text-xs font-semibold text-teal-700 hover:underline"
                    to={medicineStockLink(item.medicineId, { batch: item.batchId })}
                  >
                    Manage batch in Stock
                  </Link>
                </div>
                <div className="text-right">
                  <div className="font-bold text-[#172B36]">{formatPaise(item.lineTotalPaise, true)}</div>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
