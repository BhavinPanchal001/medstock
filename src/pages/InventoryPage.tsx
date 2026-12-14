import { packs } from '@/utils/counter';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, FileSpreadsheet, Plus, Search } from 'lucide-react';
import { Button, Card, EmptyState, ModalDialog, StatusBadge } from '@/components/ui/Primitives';
import { MedicineForm } from '@/components/receiving/SetupForms';
import { OpeningStockForm } from '@/components/receiving/OpeningStockForm';
import { StockImportDialog } from '@/components/receiving/StockImportDialog';
import { getEligibleBatchOptions, getTotalPhysicalUnits } from '@/services/pharmacySelectors';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { Medicine } from '@/types/pharmacy';
import { formatExpiryDate } from '@/utils/formatters';
import { medicineStockLink } from '@/utils/stockLinks';

export function InventoryPage() {
  const snapshot = usePharmacyStore((state) => state.snapshot);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [addingItem, setAddingItem] = useState(false);
  const [importingItems, setImportingItems] = useState(false);
  const [newMedicine, setNewMedicine] = useState<Medicine | null>(null);
  const [now] = useState(() => new Date());
  const query = params.get('q') ?? '';
  const filter = params.get('status') ?? 'all';
  const batch = params.get('batch');
  const invoice = params.get('invoice');
  const invoiceRecord = invoice
    ? (snapshot.sales.find((sale) => sale.id === invoice) ??
      snapshot.purchases.find((purchase) => purchase.id === invoice))
    : undefined;
  const invoiceMedicines = invoiceRecord ? new Set(invoiceRecord.items.map((item) => item.medicineId)) : null;
  const legacyMedicine =
    params.get('medicine') ?? snapshot.batches.find((item) => item.id === batch)?.medicineId;
  const singleInvoiceMedicine = invoiceMedicines?.size === 1 ? [...invoiceMedicines][0] : undefined;

  if (legacyMedicine) {
    const filters: Record<string, string> = {};
    if (batch) filters.batch = batch;
    if (params.get('view') === 'movements') filters.view = 'movements';
    return <Navigate replace to={medicineStockLink(legacyMedicine, filters)} />;
  }
  if (singleInvoiceMedicine && invoice) {
    return <Navigate replace to={medicineStockLink(singleInvoiceMedicine, { view: 'movements', invoice })} />;
  }

  const list = snapshot.medicines
    .filter((med) =>
      invoiceMedicines
        ? invoiceMedicines.has(med.id)
        : [med.brandName, med.genericSalt, med.strength, med.barcode]
            .join(' ')
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
    )
    .map((medicine) => {
      const options = getEligibleBatchOptions(snapshot, medicine.id, now);
      const sellable = options.reduce((total, item) => total + item.location.quantityBaseUnits, 0);
      const onHand = getTotalPhysicalUnits(snapshot, medicine.id);
      const status = sellable === 0 ? 'out' : sellable <= medicine.minStockUnits ? 'low' : 'in';
      return { medicine, onHand, sellable, status, nextBatch: options[0]?.batch };
    })
    .filter(
      (item) =>
        invoiceMedicines ||
        filter === 'all' ||
        (filter === 'blocked' ? item.onHand > item.sellable : item.status === filter),
    );

  function updateFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value && (key !== 'status' || value !== 'all')) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  function openNewMedicine(medicine: Medicine) {
    setNewMedicine(null);
    navigate(medicineStockLink(medicine.id), {
      state: { stockList: `/inventory${params.size ? `?${params}` : ''}` },
    });
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {invoiceRecord && (
        <div className="space-y-2">
          <Link
            className="inline-flex items-center gap-1 text-sm font-semibold text-teal-700 hover:underline"
            to="/inventory"
          >
            <ArrowLeft className="size-4" /> All medicines
          </Link>
          <h2 className="text-lg font-bold">Medicines on invoice {invoiceRecord.invoiceNumber}</h2>
          <p className="text-sm text-slate-600">
            Choose a medicine to see its stock movements for this invoice.
          </p>
        </div>
      )}
      {!invoiceRecord && (
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3">
          <div className="flex w-full flex-col min-[420px]:flex-row sm:w-auto items-stretch min-[420px]:items-center gap-2">
            <label className="relative min-w-0 flex-1 sm:w-64">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                aria-label="Search medicines in stock"
                placeholder="Name, strength or barcode"
                className="h-11 sm:h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-base sm:text-sm"
                value={query}
                onChange={(event) => updateFilter('q', event.target.value)}
              />
            </label>
            <select
              aria-label="Stock status"
              value={filter}
              onChange={(event) => updateFilter('status', event.target.value)}
              className="h-11 sm:h-10 rounded-lg border border-slate-200 bg-white px-3 text-base sm:text-sm"
            >
              <option value="all">All stock</option>
              <option value="low">Low stock</option>
              <option value="out">No sellable stock</option>
              <option value="blocked">Has blocked stock</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 text-sm font-semibold text-teal-700">
            <Link className="hover:underline py-2 sm:py-0" to="/expiry">
              Expiry &amp; quarantine
            </Link>
            <Button variant="outline" onClick={() => setImportingItems(true)}>
              <FileSpreadsheet className="size-4" /> Import Excel
            </Button>
            <Button onClick={() => setAddingItem(true)}>
              <Plus className="size-4" /> Add item
            </Button>
          </div>
        </div>
      )}
      {list.length === 0 && (
        <EmptyState
          icon={Search}
          title="No matching medicines"
          description="Try another search or stock filter."
        />
      )}
      <ul className="grid gap-2 lg:grid-cols-2">
        {list.map(({ medicine, onHand, sellable, status, nextBatch }) => (
          <li key={medicine.id}>
            <Card className="h-full overflow-hidden">
              <Link
                to={medicineStockLink(
                  medicine.id,
                  invoiceRecord && invoice ? { view: 'movements', invoice } : undefined,
                )}
                state={{ stockList: `/inventory${params.size ? `?${params}` : ''}` }}
                className="flex h-full items-center justify-between gap-2 px-4 py-3 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-teal-700"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm">
                      {medicine.brandName}
                      {medicine.strength && ` · ${medicine.strength}`}
                    </strong>
                    {status === 'low' && <StatusBadge label="Low stock" tone="warning" compact />}
                    {status === 'out' && <StatusBadge label="No sellable stock" tone="neutral" compact />}
                  </div>
                  <p className="text-xs text-slate-600">
                    {medicine.form} · Stock unit {medicine.baseUnitLabel}
                  </p>
                  <p className="text-xs text-slate-700">
                    <strong>{packs(medicine, sellable)} sellable</strong> · {packs(medicine, onHand)} on hand
                    {nextBatch &&
                      ` · Next expiry ${formatExpiryDate(nextBatch.expiryDate, nextBatch.expiryMonth)}`}
                  </p>
                </div>
                <ArrowRight className="size-4 shrink-0 text-teal-700" aria-hidden="true" />
              </Link>
            </Card>
          </li>
        ))}
      </ul>
      <ModalDialog
        open={addingItem}
        onClose={() => setAddingItem(false)}
        title="Add item"
        maxWidth="max-w-xl"
      >
        <MedicineForm
          onCancel={() => setAddingItem(false)}
          onSave={(medicine) => {
            setAddingItem(false);
            setNewMedicine(medicine);
          }}
        />
      </ModalDialog>
      {importingItems && <StockImportDialog onClose={() => setImportingItems(false)} />}
      <ModalDialog
        open={Boolean(newMedicine)}
        onClose={() => {
          if (newMedicine) openNewMedicine(newMedicine);
        }}
        title="Opening stock"
        maxWidth="max-w-xl"
      >
        {newMedicine && (
          <OpeningStockForm
            medicine={newMedicine}
            cancelLabel="Skip for now"
            onSave={() => openNewMedicine(newMedicine)}
            onCancel={() => openNewMedicine(newMedicine)}
          />
        )}
      </ModalDialog>
    </div>
  );
}
