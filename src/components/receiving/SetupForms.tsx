import { loose, remember } from '@/utils/counter';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Input } from '@/components/ui/Primitives';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { Medicine, Rack, Supplier } from '@/types/pharmacy';
import { toast } from 'sonner';

function SetupForm({
  children,
  label,
  onCancel,
  onSubmit,
}: {
  children: ReactNode;
  label: string;
  onCancel: () => void;
  onSubmit: (values: FormData) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(new FormData(event.currentTarget));
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Back
        </Button>
        <Button type="submit">{label}</Button>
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
  disabled,
}: {
  label: string;
  name: string;
  options: string[];
  initialValue?: string;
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
      <select
        id={id}
        name={custom ? undefined : name}
        value={selection}
        onChange={(event) => setSelection(event.target.value)}
        disabled={disabled}
        required
        className="h-11 sm:h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-base sm:text-sm disabled:bg-slate-50 disabled:text-slate-500"
      >
        <option value="" disabled>
          Select {label.toLowerCase()}
        </option>
        {choices.map((value) => (
          <option key={value} value={value}>
            {value.charAt(0).toUpperCase() + value.slice(1)}
          </option>
        ))}
        <option value={customLabelOption}>Custom…</option>
      </select>
      {custom && <Input label={`Custom ${label.toLowerCase()}`} name={name} required />}
    </div>
  );
}

export function MedicineForm({
  existing,
  scanned,
  onSave,
  onCancel,
}: {
  existing?: Medicine | null;
  scanned?: { description: string; hsn: string; gst: string };
  onSave: (medicine: Medicine) => void;
  onCancel: () => void;
}) {
  const storeId = usePharmacyStore((s) => s.snapshot.storeProfile.storeId);
  const hasBatches = usePharmacyStore((s) =>
    Boolean(existing && s.snapshot.batches.some((batch) => batch.medicineId === existing.id)),
  );
  const upsert = usePharmacyStore((s) => s.upsertMedicine);

  return (
    <SetupForm
      label="Save Medicine"
      onCancel={onCancel}
      onSubmit={(values) => {
        const medicine: Medicine = {
          id: existing?.id ?? crypto.randomUUID(),
          storeId,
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
        upsert(medicine);
        remember('packOnly.' + medicine.storeId + '.' + medicine.id, values.has('allowLoose') ? 'no' : 'yes');
        onSave(medicine);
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
        initialValue={existing?.packUnitLabel ?? 'Strip'}
        disabled={hasBatches}
      />
      <PackagingLabelField
        label="Stock unit"
        name="unit"
        options={stockUnits}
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
        sales <small className="block text-slate-500">For multi-unit packs on this browser</small>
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
        <select
          name="schedule"
          required
          defaultValue={existing?.scheduleType ?? ''}
          className="block h-11 sm:h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-base sm:text-sm"
        >
          <option value="" disabled>
            Select category
          </option>
          <option value="OTC">OTC</option>
          <option value="H">Schedule H</option>
          <option value="H1">Schedule H1</option>
        </select>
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
      onSubmit={(values) => {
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
        upsert(rack);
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
      onSubmit={(values) => {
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
        addSupplier(supplier);
        onSave(supplier);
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
