import { showError } from '@/services/api';
import { packs, loose } from '@/utils/counter';
import { useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowLeftRight, MapPin, Package } from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  Card,
  EmptyState,
  Input,
  ModalDialog,
  SelectDropdown,
  StatusBadge,
} from '@/components/ui/Primitives';
import { OpeningStockForm } from '@/components/receiving/OpeningStockForm';
import {
  getEligibleBatchOptions,
  getTotalPhysicalUnits,
  REVIEW_SECTION,
} from '@/services/pharmacySelectors';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { BatchLocation, StockMovementType } from '@/types/pharmacy';
import {
  cn,
  formatDate,
  formatDateTime,
  formatExpiryDate,
  formatPaise,
  isBatchExpired,
} from '@/utils/formatters';
import { medicineStockLink } from '@/utils/stockLinks';

const movementLabels: Record<StockMovementType, string> = {
  opening: 'Opening stock',
  purchase: 'Purchase received',
  sale: 'Sale',
  saleReturn: 'Customer return',
  purchaseReturn: 'Supplier return',
  adjustment: 'Stock adjustment',
  transfer: 'Shelf transfer',
  quarantine: 'Quarantine',
};

export function MedicineStockPage() {
  const { medicineId } = useParams();
  const { state } = useLocation();
  const [params, setParams] = useSearchParams();
  const snapshot = usePharmacyStore((value) => value.snapshot);
  const adjustStock = usePharmacyStore((value) => value.adjustStock);
  const [adjustment, setAdjustment] = useState<BatchLocation | null>(null);
  const [openingStock, setOpeningStock] = useState(false);
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [now] = useState(() => new Date());
  const medicine = snapshot.medicines.find((item) => item.id === medicineId);
  const view = params.get('view') ?? 'batches';
  const batchFilter = params.get('batch');
  const invoiceFilter = params.get('invoice');
  const typeFilter = params.get('type') as StockMovementType | null;
  const [movementSearch, setMovementSearch] = useState('');
  const backToStock = state?.stockList ?? '/inventory';
  const stockLinkClass = 'text-xs font-semibold text-teal-700 hover:underline';

  if (!medicine) {
    return (
      <div className="space-y-4">
        <Link className={stockLinkClass} to="/inventory">
          Back to stock
        </Link>
        <EmptyState
          icon={Package}
          title="Medicine not found"
          description="Choose a medicine from Stock."
        />
      </div>
    );
  }

  const batches = snapshot.batches
    .filter((batch) => batch.medicineId === medicine.id)
    .sort((first, second) => first.expiryDate.localeCompare(second.expiryDate));
  const matchingBatches = batchFilter ? batches.filter((batch) => batch.id === batchFilter) : batches;
  const batchById = new Map(batches.map((batch) => [batch.id, batch]));
  const locations = snapshot.locations.filter((item) => item.medicineId === medicine.id);
  const eligible = getEligibleBatchOptions(snapshot, medicine.id, now);
  const sellableLocations = new Set(eligible.map((item) => item.location.id));
  const sellable = eligible.reduce((total, item) => total + item.location.quantityBaseUnits, 0);
  const onHand = getTotalPhysicalUnits(snapshot, medicine.id);
  const invoiceSale = snapshot.sales.find((item) => item.id === invoiceFilter);
  const invoicePurchase = snapshot.purchases.find((item) => item.id === invoiceFilter);
  const invoice = invoiceSale ?? invoicePurchase;
  const baseMovements = snapshot.movements
    .filter((item) => {
      if (item.medicineId !== medicine.id || (batchFilter && item.batchId !== batchFilter)) return false;
      if (!invoiceFilter) return true;
      if (item.invoiceId) return item.invoiceId === invoiceFilter;
      if (item.referenceId !== invoice?.invoiceNumber) return false;
      const matchingType = invoiceSale ? ['sale', 'saleReturn'] : ['purchase', 'purchaseReturn'];
      return (
        matchingType.includes(item.type) && invoice.items.some((line) => line.batchId === item.batchId)
      );
    })
    .sort((first, second) => second.createdAt.localeCompare(first.createdAt));

  const movementCounts = new Map<StockMovementType, number>();
  for (const m of baseMovements) {
    movementCounts.set(m.type, (movementCounts.get(m.type) ?? 0) + 1);
  }

  const movements = baseMovements.filter((item) => {
    if (typeFilter && item.type !== typeFilter) return false;
    const q = movementSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      movementLabels[item.type].toLowerCase().includes(q) ||
      item.note.toLowerCase().includes(q) ||
      item.sectionCode.toLowerCase().includes(q) ||
      item.referenceId.toLowerCase().includes(q) ||
      item.actorName.toLowerCase().includes(q)
    );
  });

  const history = (view === 'purchases' ? snapshot.purchases : snapshot.sales).flatMap((inv) =>
    inv.items
      .filter((i) => i.medicineId === medicine.id && (!batchFilter || i.batchId === batchFilter))
      .map((i) => ({ inv, i })),
  );
  function setFilter(key: string, value?: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true, state },
    );
  }

  async function saveAdjustment() {
    const count = Number(quantity);
    if (!adjustment || !quantity.trim() || !Number.isSafeInteger(count) || count < 0 || !reason.trim()) {
      toast.error('Enter a whole quantity of 0 or greater and a reason.');
      return;
    }
    try {
      await adjustStock({
        expectedQuantityBaseUnits: adjustment.quantityBaseUnits,
        batchId: adjustment.batchId,
        sectionCode: adjustment.sectionCode,
        newQuantityBaseUnits: count,
        reason: reason.trim(),
      });
    } catch (error) {
      showError(error);
      return;
    }
    setAdjustment(null);
    toast.success('Stock count updated.');
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <Link
        className="inline-flex items-center gap-1 text-sm font-semibold text-teal-700 hover:underline"
        to={backToStock}
      >
        <ArrowLeft className="size-4" />{' '}
        {backToStock.includes('invoice=') ? 'Back to invoice items' : 'Back to stock'}
      </Link>
      <Card className="space-y-4 p-4 sm:p-5">
        <div className="space-y-2">
          <h2 className="text-xl font-bold sm:text-2xl">{medicine.brandName}</h2>
          <p className="mt-1 text-sm text-slate-600">
            {[medicine.strength, medicine.form, medicine.genericSalt, medicine.manufacturer]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {medicine.unitsPerPack} {medicine.baseUnitLabel} per {medicine.packUnitLabel} ·{' '}
            {loose(medicine) ? 'Individual units allowed' : 'Whole packs only'}{' '}
            {medicine.barcode && ` · Barcode ${medicine.barcode}`}
          </p>
          <Button size="sm" variant="outline" onClick={() => setOpeningStock(true)}>
            Add opening stock
          </Button>
        </div>
        <dl className="grid grid-cols-3 gap-2 border-t border-slate-200 pt-3 text-sm">
          <div>
            <dt className="text-xs text-slate-600">On hand</dt>
            <dd className="text-lg font-bold">{packs(medicine, onHand)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-600">Sellable</dt>
            <dd className="text-lg font-bold text-teal-800">{packs(medicine, sellable)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-600">Batches</dt>
            <dd className="text-lg font-bold">{batches.length}</dd>
          </div>
        </dl>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1">
          {(['batches', 'purchases', 'sales', 'movements'] as const).map((tab) => (
            <Button
              key={tab}
              size="sm"
              variant={view === tab ? 'primary' : 'ghost'}
              aria-pressed={view === tab}
              onClick={() => setFilter('view', tab === 'batches' ? undefined : tab)}
            >
              {tab === 'batches'
                ? 'Batches & shelves'
                : tab === 'purchases'
                  ? 'Purchases'
                  : tab === 'sales'
                    ? 'Sales'
                    : 'Movements'}
            </Button>
          ))}
        </div>
        {(batches.length > 1 || batchFilter) && (
          <SelectDropdown
            aria-label="Filter by batch"
            value={batchFilter ?? ''}
            onChange={(val) => setFilter('batch', val)}
            className="h-9 text-sm"
            wrapperClassName="max-w-full min-w-[150px]"
            options={[
              { value: '', label: 'All batches' },
              ...batches.map((batch) => ({ value: batch.id, label: batch.batchNumber })),
              ...(batchFilter && !batchById.has(batchFilter)
                ? [{ value: batchFilter, label: 'Batch unavailable' }]
                : []),
            ]}
          />
        )}
      </div>

      {view === 'purchases' || view === 'sales' ? (
        <Card className="overflow-x-auto">
          <table className="counter-grid">
            <thead>
              <tr>
                {[
                  'Invoice',
                  'Date',
                  view === 'sales' ? 'Customer' : 'Supplier',
                  'Batch',
                  'Quantity',
                  'Amount',
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {history.map(({ inv, i }, index) => (
                <tr key={index}>
                  <td>
                    <Link className={stockLinkClass} to={'/' + view + '/' + encodeURIComponent(inv.id)}>
                      {inv.invoiceNumber}
                    </Link>
                    {inv.isReturned && <small>Returned</small>}
                  </td>
                  <td>{formatDate('invoiceDate' in inv ? inv.invoiceDate : inv.createdAt)}</td>
                  <td>{'supplierName' in inv ? inv.supplierName : inv.customerName}</td>
                  <td>{i.batchNumber}</td>
                  <td>
                    {packs(medicine, 'totalBaseUnits' in i ? i.totalBaseUnits : i.baseUnitsDeducted)}
                  </td>
                  <td>{formatPaise(i.lineTotalPaise, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!history.length && <p className="p-4 text-sm">No matching {view}</p>}
        </Card>
      ) : view === 'batches' ? (
        <section aria-label="Batches and shelves" className="space-y-3">
          {matchingBatches.length > 0 && (
            <Card className="overflow-x-auto">
              <table className="counter-grid">
                <thead>
                  <tr>
                    {[
                      'Batch',
                      'Expiry',
                      'Shelf',
                      'On hand',
                      'Cost / pack',
                      'MRP',
                      'Sale / pack',
                      'Status',
                    ].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matchingBatches.flatMap((b) =>
                    locations
                      .filter((l) => l.batchId === b.id)
                      .map((l) => (
                        <tr key={l.id}>
                          <td>
                            <button className={stockLinkClass} onClick={() => setFilter('batch', b.id)}>
                              {b.batchNumber}
                            </button>
                          </td>
                          <td>{formatExpiryDate(b.expiryDate, b.expiryMonth)}</td>
                          <td>{l.sectionCode}</td>
                          <td>{packs(medicine, l.quantityBaseUnits)}</td>
                          <td>{formatPaise(b.purchaseRatePaisePerPack, true)}</td>
                          <td>{formatPaise(b.mrpPaisePerPack, true)}</td>
                          <td>{formatPaise(b.saleRatePaisePerPack, true)}</td>
                          <td>
                            {b.returnedToSupplier
                              ? 'Returned'
                              : isBatchExpired(b, now)
                                ? 'Expired'
                                : !l.quantityBaseUnits
                                  ? 'Empty'
                                  : sellableLocations.has(l.id)
                                    ? 'Available'
                                    : 'Blocked'}
                          </td>
                        </tr>
                      )),
                  )}
                </tbody>
              </table>
            </Card>
          )}
          {!matchingBatches.length && (
            <EmptyState
              icon={Package}
              title="No batches to show"
              description="Received batches will appear here with their shelf balances."
            />
          )}
          {matchingBatches.map((batch) => {
            const batchLocations = locations.filter((item) => item.batchId === batch.id);
            const expired = isBatchExpired(batch, now);
            const badge = batch.returnedToSupplier
              ? 'Returned'
              : expired
                ? 'Expired'
                : batch.isQuarantined
                  ? 'Quarantined'
                  : '';
            return (
              <Card key={batch.id} className="overflow-hidden">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 bg-slate-50 p-4">
                  <div>
                    <h3 className="font-bold">Batch {batch.batchNumber}</h3>
                    <p className="text-sm text-slate-600">
                      Expires {formatExpiryDate(batch.expiryDate, batch.expiryMonth)}
                      {batch.manufactureDate && ` · Manufactured ${formatDate(batch.manufactureDate)}`}
                    </p>
                    <p className="mt-1 text-xs text-slate-600">
                      Per {medicine.packUnitLabel}: cost {formatPaise(batch.purchaseRatePaisePerPack)} ·
                      MRP {formatPaise(batch.mrpPaisePerPack)} · selling price{' '}
                      {formatPaise(batch.saleRatePaisePerPack)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {badge && <StatusBadge label={badge} tone="danger" compact />}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setParams(
                          (previous) => {
                            const next = new URLSearchParams(previous);
                            next.set('view', 'movements');
                            next.set('batch', batch.id);
                            next.delete('invoice');
                            return next;
                          },
                          { state },
                        )
                      }
                    >
                      Batch movements
                    </Button>
                  </div>
                </div>
                {batchLocations.length === 0 && (
                  <p className="p-4 text-sm text-slate-600">No shelf balances for this batch.</p>
                )}
                <ul className="divide-y divide-slate-100">
                  {batchLocations.map((location) => (
                    <li
                      key={location.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-bold">
                          <MapPin className="size-4 text-teal-700" /> {location.sectionCode}
                        </div>
                        <p className="text-xs text-slate-600">
                          {packs(medicine, location.quantityBaseUnits)}
                          {location.sectionCode === REVIEW_SECTION && ' · Returns review'}
                          {location.sectionCode !== REVIEW_SECTION &&
                            location.quantityBaseUnits > 0 &&
                            !sellableLocations.has(location.id) &&
                            ' · Blocked from sale'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setAdjustment(location);
                            setQuantity(String(location.quantityBaseUnits));
                            setReason('');
                          }}
                        >
                          Adjust count
                        </Button>
                        {location.quantityBaseUnits > 0 && (
                          <Link
                            className="inline-flex items-center gap-1 rounded-md border border-teal-700 px-3 py-2 text-sm font-semibold text-teal-700 hover:bg-teal-50"
                            to={`/racks?section=${encodeURIComponent(location.sectionCode)}`}
                          >
                            <ArrowLeftRight className="size-4" />
                            Move to shelf
                          </Link>
                        )}
                        {sellableLocations.has(location.id) &&
                          (loose(medicine) || location.quantityBaseUnits >= medicine.unitsPerPack) && (
                            <Link
                              className={stockLinkClass}
                              to={`/billing?${new URLSearchParams({ medicine: medicine.id, batch: batch.id, section: location.sectionCode })}`}
                            >
                              Use in sale
                            </Link>
                          )}
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </section>
      ) : (
        <section aria-label="Stock movements" className="space-y-3">
          {invoiceFilter && (
            <Card className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
              <span>
                Invoice <strong>{invoice?.invoiceNumber ?? invoiceFilter}</strong>
              </span>
              <Button size="sm" variant="outline" onClick={() => setFilter('invoice')}>
                Clear invoice filter
              </Button>
            </Card>
          )}
          <Card className="p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="search"
                aria-label="Search movements"
                value={movementSearch}
                onChange={(e) => setMovementSearch(e.target.value)}
                placeholder="Search note, shelf (e.g. A-02-03), invoice #, or staff..."
                className="h-9 w-full sm:w-80 rounded-lg border border-slate-200 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#0F766E]/30 focus:border-[#0F766E]"
              />
              {(typeFilter || movementSearch || batchFilter) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setMovementSearch('');
                    setParams(
                      (current) => {
                        const next = new URLSearchParams(current);
                        next.delete('type');
                        next.delete('batch');
                        return next;
                      },
                      { replace: true, state },
                    );
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
            <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
              <button
                type="button"
                onClick={() => setFilter('type')}
                className={cn(
                  'min-h-[40px] sm:min-h-0 px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer transition-colors shrink-0 whitespace-nowrap',
                  !typeFilter
                    ? 'bg-[#CCFBF1] border-[#0F766E] text-[#0F766E]'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50',
                )}
              >
                All ({baseMovements.length})
              </button>
              {(Object.keys(movementLabels) as StockMovementType[]).map((mType) => {
                const count = movementCounts.get(mType) ?? 0;
                const active = typeFilter === mType;
                return (
                  <button
                    key={mType}
                    type="button"
                    onClick={() => setFilter('type', active ? undefined : mType)}
                    className={cn(
                      'min-h-[40px] sm:min-h-0 px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer transition-colors shrink-0 whitespace-nowrap',
                      active
                        ? 'bg-[#CCFBF1] border-[#0F766E] text-[#0F766E]'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50',
                    )}
                  >
                    {movementLabels[mType]} ({count})
                  </button>
                );
              })}
            </div>
          </Card>
          {!movements.length && (
            <EmptyState
              icon={ArrowLeftRight}
              title="No movements to show"
              description={
                typeFilter || movementSearch || batchFilter
                  ? 'No stock movements match the active filters.'
                  : 'Stock changes for this medicine will appear here.'
              }
            />
          )}
          {movements.map((movement) => {
            const purchase =
              ['purchase', 'purchaseReturn'].includes(movement.type) &&
              snapshot.purchases.find((item) =>
                movement.invoiceId
                  ? item.id === movement.invoiceId
                  : item.invoiceNumber === movement.referenceId &&
                    item.items.some((line) => line.batchId === movement.batchId),
              );
            const sale =
              ['sale', 'saleReturn'].includes(movement.type) &&
              snapshot.sales.find((item) =>
                movement.invoiceId
                  ? item.id === movement.invoiceId
                  : item.invoiceNumber === movement.referenceId,
              );
            const delta = movement.quantityDeltaBaseUnits;
            const transfer = movement.type === 'transfer';
            return (
              <Card key={movement.id} className="flex flex-wrap items-start justify-between gap-3 p-3.5">
                <div className="min-w-0 space-y-1">
                  <h3 className="text-sm font-bold">{movementLabels[movement.type]}</h3>
                  <p className="break-words text-xs text-slate-600">
                    {movement.note} · {movement.sectionCode} · {formatDateTime(movement.createdAt)} ·{' '}
                    {movement.actorName}
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <Link
                      className={stockLinkClass}
                      state={state}
                      to={medicineStockLink(medicine.id, { batch: movement.batchId })}
                    >
                      Batch {batchById.get(movement.batchId)?.batchNumber ?? movement.batchId}
                    </Link>
                    {purchase && (
                      <Link
                        className={stockLinkClass}
                        to={`/purchases/${encodeURIComponent(purchase.id)}`}
                      >
                        Purchase {purchase.invoiceNumber}
                      </Link>
                    )}
                    {sale && (
                      <Link className={stockLinkClass} to={`/sales/${encodeURIComponent(sale.id)}`}>
                        Sale {sale.invoiceNumber}
                      </Link>
                    )}
                  </div>
                </div>
                <span
                  className={cn(
                    'shrink-0 text-sm font-bold',
                    transfer || delta === 0
                      ? 'text-slate-600'
                      : delta > 0
                        ? 'text-green-700'
                        : 'text-red-700',
                  )}
                >
                  {transfer ? `${Math.abs(delta)} moved` : `${delta > 0 ? '+' : ''}${delta}`}{' '}
                  {medicine.baseUnitLabel}(s)
                </span>
              </Card>
            );
          })}
        </section>
      )}

      <ModalDialog
        open={openingStock}
        onClose={() => setOpeningStock(false)}
        title="Opening stock"
        maxWidth="max-w-xl"
      >
        <OpeningStockForm
          medicine={medicine}
          onCancel={() => setOpeningStock(false)}
          onSave={() => {
            setOpeningStock(false);
            setParams({}, { replace: true, state });
          }}
        />
      </ModalDialog>
      <ModalDialog
        open={Boolean(adjustment)}
        onClose={() => setAdjustment(null)}
        title="Adjust shelf count"
        maxWidth="max-w-sm"
      >
        {adjustment && (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              saveAdjustment();
            }}
          >
            <p className="text-sm text-slate-600">
              Batch {batchById.get(adjustment.batchId)?.batchNumber} · Shelf {adjustment.sectionCode}
            </p>
            <Input
              label="New quantity"
              type="number"
              min={0}
              step={1}
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              required
            />
            <Input
              label="Reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              required
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setAdjustment(null)}>
                Cancel
              </Button>
              <Button type="submit">Save adjustment</Button>
            </div>
          </form>
        )}
      </ModalDialog>
    </div>
  );
}
