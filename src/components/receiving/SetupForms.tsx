import { OpeningStockFields } from './OpeningStockForm';
import { readOpeningStock } from '@/services/openingStock';
import { showError } from '@/services/api';
import { loose } from '@/utils/counter';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Input, SelectDropdown } from '@/components/ui/Primitives';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { Medicine, Rack, Supplier } from '@/types/pharmacy';
import { toast } from 'sonner';

function SetupForm({
  children,
  side,
  label,
  onCancel,
  onSubmit,
}: {
  children: ReactNode;
  side?: ReactNode;
  label: string;
  onCancel: () => void;
  onSubmit: (values: FormData) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    onSubmit(new FormData(event.currentTarget))
      .catch(showError)
      .finally(() => setSaving(false));
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <div className={side ? 'grid gap-5 lg:grid-cols-[1.15fr_1fr]' : undefined}>
        <div className="min-w-0">
          {side && <h4 className="mb-4 text-sm font-bold">Medicine details</h4>}
          <div className="grid gap-3 sm:grid-cols-2">{children}</div>
        </div>
        {side}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Back
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? 'Saving…' : label}
        </Button>
      </div>
    </form>
  );
}

function field(values: FormData, name: string) {
  return String(values.get(name) ?? '').trim();
}

const stockUnits = ['tablet', 'capsule', 'bottle', 'tube', 'sachet', 'vial', 'ampoule', 'piece'];
const packLabels = ['Strip', 'Bottle', 'Tube', 'Sachet', 'Vial', 'Ampoule', 'Box', 'Pack'];
const customLabelOption = '__custom_label__';

function PackagingLabelField({
  label,
  name,
  options,
  initialValue = '',
  onLabelChange,
  disabled,
}: {
  label: string;
  name: string;
  options: string[];
  initialValue?: string;
  onLabelChange?: (label: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  const [selection, setSelection] = useState(initialValue);
  const custom = selection === customLabelOption;
  const choices = initialValue && !options.includes(initialValue) ? [...options, initialValue] : options;

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-semibold text-[#64748B]">
        {label}
      </label>
      <SelectDropdown
        id={id}
        name={custom ? undefined : name}
        value={selection}
        onChange={(next) => {
          setSelection(next);
          onLabelChange?.(next === customLabelOption ? '' : next);
        }}
        disabled={disabled}
        required
        placeholder={`Select ${label.toLowerCase()}`}
        wrapperClassName="w-full"
        options={[
          ...choices.map((value) => ({
            value,
            label: value.charAt(0).toUpperCase() + value.slice(1),
          })),
          { value: customLabelOption, label: 'Custom…' },
        ]}
      />
      {custom && (
        <Input
          label={`Custom ${label.toLowerCase()}`}
          name={name}
          required
          onChange={(e) => onLabelChange?.(e.target.value.trim())}
        />
      )}
    </div>
  );
}

export function MedicineForm({
  existing,
  scanned,
  includeOpeningStock = false,
  onSave,
  onCancel,
}: {
  existing?: Medicine | null;
  includeOpeningStock?: boolean;
  scanned?: { description: string; hsn: string; gst: string };
  onSave: (medicine: Medicine) => void;
  onCancel: () => void;
}) {
  const storeId = usePharmacyStore((s) => s.snapshot.storeProfile.storeId);
  const hasBatches = usePharmacyStore((s) =>
    Boolean(existing && s.snapshot.batches.some((batch) => batch.medicineId === existing.id)),
  );
  const upsert = usePharmacyStore((s) => s.upsertMedicine);
  const importItems = usePharmacyStore((s) => s.importStockItems);
  const hasRacks = usePharmacyStore((s) => s.snapshot.racks.length > 0);
  const canAdjust = usePharmacyStore((s) => {
    const staff = s.snapshot.staff.find((member) => member.id === s.activeStaffId);
    return staff?.role === 'owner' || staff?.permissions.inventoryAdjust;
  });
  const [pack, setPack] = useState('Strip');
  const [unit, setUnit] = useState('tablet');
  const [addStock, setAddStock] = useState(true);
  const newItem = includeOpeningStock && !existing;
  const withStock = newItem && canAdjust && hasRacks && addStock;

  return (
    <SetupForm
      label={newItem ? 'Save item' : 'Save Medicine'}
      side={
        newItem && (
          <section className="min-w-0 space-y-4 border-t border-slate-200 pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5">
            <h4 className="text-sm font-bold">Pricing &amp; opening stock</h4>
            {!canAdjust ? (
              <p className="text-sm text-slate-600">Stock adjustments require inventory permission.</p>
            ) : !hasRacks ? (
              <p className="text-sm text-slate-600">
                Create a rack in Manage Racks to add pricing and stock. You can save the medicine without
                stock now.
              </p>
            ) : (
              <>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={addStock} onChange={(e) => setAddStock(e.target.checked)} />
                  Add opening stock now
                </label>
                <fieldset hidden={!addStock} disabled={!addStock} className="min-w-0 space-y-4">
                  <OpeningStockFields pack={pack || 'pack'} unit={unit || 'unit'} />
                </fieldset>
                {!addStock && (
                  <p className="text-sm text-slate-600">Add batch prices later when you receive stock.</p>
                )}
              </>
            )}
          </section>
        )
      }
      onCancel={onCancel}
      onSubmit={async (values) => {
        const medicine: Medicine = {
          id: existing?.id ?? crypto.randomUUID(),
          storeId,
          packOnly: !values.has('allowLoose'),
          brandName: field(values, 'name'),
          genericSalt: field(values, 'generic'),
          manufacturer: field(values, 'manufacturer'),
          category: field(values, 'category') || 'Other',
          form: field(values, 'form'),
          strength: field(values, 'strength'),
          baseUnitLabel: hasBatches && existing ? existing.baseUnitLabel : field(values, 'unit'),
          packUnitLabel: hasBatches && existing ? existing.packUnitLabel : field(values, 'pack'),
          unitsPerPack: hasBatches && existing ? existing.unitsPerPack : Number(field(values, 'units')),
          stripsPerBox: hasBatches && existing ? existing.stripsPerBox : Number(field(values, 'box')),
          barcode: field(values, 'barcode'),
          hsnCode: field(values, 'hsn'),
          gstPercent: Number(field(values, 'gst')),
          minStockUnits: Number(field(values, 'minimum')),
          scheduleType: field(values, 'schedule') as Medicine['scheduleType'],
        };
        if (
          ![
            medicine.brandName,
            medicine.manufacturer,
            medicine.form,
            medicine.baseUnitLabel,
            medicine.packUnitLabel,
          ].every(Boolean)
        ) {
          toast.error('Enter the name, manufacturer, form and pack details.');
          return;
        }
        if (
          ![
            medicine.unitsPerPack,
            medicine.stripsPerBox,
            medicine.unitsPerPack * medicine.stripsPerBox,
          ].every((count) => Number.isSafeInteger(count) && count > 0)
        ) {
          toast.error('Enter valid positive whole numbers for units per pack and packs per box.');
          return;
        }
        if (withStock) {
          // The import API commits the medicine and its first batch together.
          const { id: _id, storeId: _store, ...details } = medicine;
          const [saved] = await importItems([
            { row: 1, medicine: details, opening: readOpeningStock(values) },
          ]);
          onSave({ ...medicine, id: saved.medicineId });
          return;
        }
        onSave(await upsert(medicine));
      }}
    >
      <Input
        label="Medicine name"
        name="name"
        defaultValue={existing?.brandName ?? scanned?.description}
        required
        autoFocus
      />
      <Input label="Manufacturer" name="manufacturer" defaultValue={existing?.manufacturer} required />
      <Input label="Generic name" name="generic" defaultValue={existing?.genericSalt} />
      <Input label="Strength" name="strength" defaultValue={existing?.strength} placeholder="e.g. 500 mg" />
      <Input
        label="Form"
        name="form"
        defaultValue={existing?.form}
        placeholder="Tablet, syrup, cream"
        required
      />
      <Input label="Category" name="category" defaultValue={existing?.category} />
      {hasBatches && (
        <p className="text-sm text-slate-600 sm:col-span-2">
          This medicine has batch records. Create a new medicine entry for a different pack size.
        </p>
      )}
      <PackagingLabelField
        label="Pack label"
        name="pack"
        options={packLabels}
        onLabelChange={setPack}
        initialValue={existing?.packUnitLabel ?? 'Strip'}
        disabled={hasBatches}
      />
      <PackagingLabelField
        label="Stock unit"
        name="unit"
        options={stockUnits}
        onLabelChange={setUnit}
        initialValue={existing?.baseUnitLabel ?? 'tablet'}
        disabled={hasBatches}
      />
      <Input
        label="Units per pack"
        name="units"
        type="number"
        min="1"
        step="1"
        defaultValue={existing?.unitsPerPack ?? 1}
        disabled={hasBatches}
        required
      />
      <Input
        label="Packs per box"
        name="box"
        type="number"
        min="1"
        step="1"
        defaultValue={existing?.stripsPerBox ?? 1}
        disabled={hasBatches}
        required
      />
      <Input label="Barcode" name="barcode" defaultValue={existing?.barcode} />
      <Input label="HSN" name="hsn" defaultValue={existing?.hsnCode ?? scanned?.hsn} />
      <Input
        label="GST %"
        name="gst"
        type="number"
        min="0"
        max="100"
        step="0.01"
        defaultValue={existing?.gstPercent ?? scanned?.gst ?? 0}
        required
      />
      <label className="text-sm">
        <input type="checkbox" name="allowLoose" defaultChecked={!existing || loose(existing)} /> Allow loose
        sales <small className="block text-slate-500">For multi-unit packs across this store</small>
      </label>
      <Input
        label="Low stock level"
        name="minimum"
        type="number"
        min="0"
        step="1"
        defaultValue={existing?.minStockUnits ?? 0}
        required
      />
      <label className="space-y-1.5 text-xs font-semibold text-slate-600">
        <span>Prescription category</span>
        <SelectDropdown
          name="schedule"
          required
          defaultValue={existing?.scheduleType ?? ''}
          placeholder="Select category"
          wrapperClassName="w-full"
          options={[
            { value: 'OTC', label: 'OTC' },
            { value: 'H', label: 'Schedule H' },
            { value: 'H1', label: 'Schedule H1' },
          ]}
        />
      </label>
    </SetupForm>
  );
}

export function CreateRackForm({ onSave, onCancel }: { onSave: (rack: Rack) => void; onCancel: () => void }) {
  const racks = usePharmacyStore((s) => s.snapshot.racks);
  const upsert = usePharmacyStore((s) => s.upsertRack);
  return (
    <SetupForm
      label="Save Rack"
      onCancel={onCancel}
      onSubmit={async (values) => {
        const code = field(values, 'code').toUpperCase();
        const name = field(values, 'name');
        if (!name || !/^[A-Z0-9]{1,8}$/.test(code) || racks.some((rack) => rack.code === code)) {
          toast.error('Enter a name and a unique rack code using up to 8 letters or digits.');
          return;
        }
        const rack = {
          code,
          name,
          shelves: Number(field(values, 'shelves')),
          sectionsPerShelf: Number(field(values, 'sections')),
          description: field(values, 'description'),
        };
        await upsert(rack);
        onSave(rack);
      }}
    >
      <Input label="Rack code" name="code" required maxLength={8} autoFocus />
      <Input label="Rack name" name="name" required />
      <Input label="Shelves" name="shelves" type="number" min="1" max="20" defaultValue="3" required />
      <Input
        label="Sections per shelf"
        name="sections"
        type="number"
        min="1"
        max="20"
        defaultValue="3"
        required
      />
      <Input label="Description" name="description" />
    </SetupForm>
  );
}

export function CreateSupplierForm({
  name,
  onSave,
  onCancel,
}: {
  name?: string;
  onSave: (supplier: Supplier) => void;
  onCancel: () => void;
}) {
  const storeId = usePharmacyStore((s) => s.snapshot.storeProfile.storeId);
  const addSupplier = usePharmacyStore((s) => s.addSupplier);
  return (
    <SetupForm
      label="Save Supplier"
      onCancel={onCancel}
      onSubmit={async (values) => {
        const supplier: Supplier = {
          id: crypto.randomUUID(),
          storeId,
          name: field(values, 'name'),
          address: field(values, 'address'),
          drugLicenceNo: field(values, 'licence'),
          gstin: field(values, 'gstin'),
          phone: field(values, 'phone'),
          contactPerson: field(values, 'contact'),
          outstandingPaise: 0,
        };
        if (!supplier.name || !supplier.address || !supplier.drugLicenceNo) {
          toast.error('Enter the supplier name, address and drug licence number.');
          return;
        }
        onSave(await addSupplier(supplier));
      }}
    >
      <Input label="Supplier name" name="name" defaultValue={name} required autoFocus />
      <Input label="Address" name="address" required />
      <Input label="Drug licence number" name="licence" required />
      <Input label="GSTIN" name="gstin" />
      <Input label="Contact person" name="contact" />
      <Input label="Phone" name="phone" type="tel" />
    </SetupForm>
  );
}
