import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button, Input, SelectDropdown } from '@/components/ui/Primitives';
import { getAllSections } from '@/services/pharmacySelectors';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { Medicine, OpeningStockEntry } from '@/types/pharmacy';

export function OpeningStockForm({ medicine, onSave, onCancel, cancelLabel = 'Cancel' }: {
  medicine: Medicine;
  onSave: () => void;
  onCancel: () => void;
  cancelLabel?: string;
}) {
  const snapshot = usePharmacyStore((state) => state.snapshot);
  const addOpeningStock = usePharmacyStore((state) => state.addOpeningStock);
  const [batchId, setBatchId] = useState('');
  const [monthOnly, setMonthOnly] = useState(false);
  const batches = snapshot.batches.filter((batch) => batch.medicineId === medicine.id && !batch.returnedToSupplier);
  const sections = getAllSections(snapshot.racks);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const read = (key: string) => String(fields.get(key) ?? '').trim();
    const expiry = read('expiry');
    const [year, month] = expiry.split('-').map(Number);
    const expiryDate = monthOnly && expiry
      ? `${expiry}-${new Date(year, month, 0).getDate()}`
      : expiry;
    const entry: OpeningStockEntry = {
      medicineId: medicine.id,
      sectionCode: read('section'),
      quantityBaseUnits: Number(read('quantity')),
      batch: batchId ? { id: batchId } : {
        batchNumber: read('batchNumber'),
        expiryDate,
        expiryMonth: monthOnly ? expiry : undefined,
        manufactureDate: read('manufactured') || undefined,
        mrpPaisePerPack: Math.round(Number(read('mrp')) * 100),
        saleRatePaisePerPack: Math.round(Number(read('saleRate')) * 100),
        purchaseRatePaisePerPack: Math.round(Number(read('cost')) * 100),
      },
    };

    try {
      await addOpeningStock(entry);
      toast.success('Opening stock recorded.');
      onSave();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not record opening stock.');
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-slate-600">Enter the quantity of <strong>{medicine.brandName}</strong> already on hand. This records an opening stock movement.</p>
      {batches.length > 0 && (
        <label className="block space-y-1.5 text-xs font-semibold text-slate-600">
          <span>Batch</span>
          <SelectDropdown
            aria-label="Batch"
            value={batchId}
            onChange={setBatchId}
            wrapperClassName="w-full"
            options={[
              { value: '', label: 'New batch' },
              ...batches.map((batch) => ({ value: batch.id, label: batch.batchNumber })),
            ]}
          />
        </label>
      )}
      {!batchId && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Batch number" name="batchNumber" required />
          <Input key={String(monthOnly)} label={monthOnly ? 'Expiry month' : 'Expiry date'} name="expiry" type={monthOnly ? 'month' : 'date'} required />
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={monthOnly} onChange={(event) => setMonthOnly(event.target.checked)} />
            Pack shows only month and year
          </label>
          <Input label="Manufacturing date (optional)" name="manufactured" type="date" />
          <Input label={`MRP (₹ per ${medicine.packUnitLabel})`} name="mrp" type="number" min="0.01" step="0.01" required />
          <Input label={`Selling price (₹ per ${medicine.packUnitLabel})`} name="saleRate" type="number" min="0.01" step="0.01" required />
          <Input label={`Cost (₹ per ${medicine.packUnitLabel}, if known)`} name="cost" type="number" min="0" step="0.01" />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1.5 text-xs font-semibold text-slate-600">
          <span>Shelf section</span>
          <SelectDropdown
            aria-label="Shelf section"
            name="section"
            defaultValue=""
            required
            placeholder="Select a shelf"
            wrapperClassName="w-full"
            options={sections.map((section) => ({
              value: section.code,
              label: `${section.code} · ${section.label}`,
            }))}
          />
        </label>
        <Input label={`Quantity in ${medicine.baseUnitLabel}(s)`} name="quantity" type="number" min="1" step="1" required />
      </div>
      {!sections.length && <p className="text-sm text-slate-600">Create a rack from Stock before recording a shelf quantity.</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>{cancelLabel}</Button>
        <Button type="submit" disabled={!sections.length}>Save opening stock</Button>
      </div>
    </form>
  );
}
