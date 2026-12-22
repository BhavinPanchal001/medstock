import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button, ModalDialog } from '@/components/ui/Primitives';
import { getAllSections } from '@/services/pharmacySelectors';
import { readStockWorkbook } from '@/services/readStockWorkbook';
import { stockImportColumns, stockImportConflicts, type StockImportRow } from '@/services/stockImport';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { formatPaise } from '@/utils/formatters';

export function StockImportDialog({ onClose }: { onClose: () => void }) {
  const snapshot = usePharmacyStore((state) => state.snapshot);
  const importItems = usePharmacyStore((state) => state.importStockItems);
  const fileInput = useRef<HTMLInputElement>(null);
  const [workbook, setWorkbook] = useState<{ name: string; rows: StockImportRow[] }>();
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const sections = useMemo(() => getAllSections(snapshot.racks), [snapshot.racks]);
  const preview = useMemo(() => {
    if (!workbook) return;
    const entries = workbook.rows.map((row) => row.entry);
    const conflicts = stockImportConflicts(snapshot, entries);
    const rows = workbook.rows.map((row) => ({ ...row, errors: [...row.errors, ...(conflicts.get(row.row) ?? [])] }));
    return { rows, entries, issueCount: rows.filter((row) => row.errors.length).length };
  }, [snapshot, workbook]);

  async function selectFile(file?: File) {
    setWorkbook(undefined);
    setError('');
    if (!file) return;
    setReading(true);
    try {
      setWorkbook({ name: file.name, rows: await readStockWorkbook(file) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read the workbook.');
    } finally {
      setReading(false);
    }
  }

  async function commit() {
    if (!preview || preview.issueCount || saving) return;
    setSaving(true);
    setError('');
    try {
      await importItems(preview.entries);
      const count = preview.entries.length;
      toast.success('Imported ' + count + (count === 1 ? ' item.' : ' items.'));
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the import.');
      setSaving(false);
    }
  }

  return (
    <ModalDialog open onClose={() => { if (!saving) onClose(); }} title="Import Excel" maxWidth="max-w-4xl">
      <div className="space-y-4 text-sm">
        <div className="space-y-2">
          <h3 className="font-semibold">Before you import</h3>
          <p>Sign in as the owner or with Adjust Stock permission. Enter categories and manufacturers directly in Excel. A blank category becomes Other.</p>
          <p>Shelf section is optional. Blank shelves keep opening stock sellable under UNASSIGNED. To assign it later, open Stock → medicine → Move to shelf and choose the destination and quantity.</p>
          <details className="rounded-lg border border-slate-200 p-3">
            <summary className="cursor-pointer font-semibold text-teal-700">Step-by-step setup and Excel rules</summary>
            <ol className="mt-2 list-decimal space-y-2 pl-5">
              <li>For staff access, the owner opens Staff &amp; Permissions and finds the staff member. If Adjust Stock has no check mark, select it once. The staff member must sign in again after a permission change.</li>
              <li>If the section is missing, leave it blank or close this window. Go to Manage Racks → Create rack. Enter a unique rack code (1–8 letters or digits), rack name, shelves and sections per shelf. Select Save Rack, then return to Stock → Import Excel and check the section code.</li>
              <li>Download the starter workbook. Keep the Items sheet and row 1 headers. Start in row 2 with one new medicine per row. Use values only, up to 1,000 rows and 5 MB per .xlsx file.</li>
              <li>Fill Medicine name, Manufacturer, Form, Stock unit, Pack label and Prescription category (OTC, H or H1). Check Stock first. The same name, manufacturer, strength and form cannot repeat. Use a unique barcode if provided. Format barcode, HSN and batch number as text to keep leading zeros.</li>
              <li>Check Units per pack and Packs per box before adding stock. Both default to 1 and cannot change after receipt. Allow loose sales defaults to Yes. Choose No for whole packs only. Enter GST as a number (5 for 5%). GST and Low stock level default to 0.</li>
              <li>For zero stock leave batch, dates, shelf, quantity and prices blank. Otherwise enter batch number, expiry (YYYY-MM or YYYY-MM-DD), opening quantity in whole stock units, MRP and selling price in rupees per pack. Two strips of 10 tablets mean 20 tablets. Selling price cannot exceed MRP. Purchase price per pack (also accepted as Cost per pack) and manufacturing date (YYYY-MM-DD) are optional.</li>
              <li>Choose the workbook, expand each medicine and stock entry to check the values, then fix any errors in Excel and choose the file again. If a save is uncertain, retry with the identical file. After success, verify the balances in Stock. For an existing item, open it in Stock and select Add opening stock for another batch.</li>
            </ol>
          </details>
          <a href={import.meta.env.BASE_URL + 'medstock-item-import.xlsx'} download
            className="inline-block font-semibold text-teal-700 hover:underline">Download starter workbook</a>
          <details className="text-slate-600">
            <summary className="cursor-pointer font-medium">Available shelf sections</summary>
            <p className="mt-2 break-words">{sections.map(({ code }) => code).join(', ') || 'Create a rack before importing opening stock.'}</p>
          </details>
        </div>
        <div>
          <Button type="button" variant="outline" disabled={reading || saving} onClick={() => fileInput.current?.click()}>
            {workbook ? 'Choose another workbook' : 'Choose workbook (.xlsx)'}
          </Button>
          <input hidden ref={fileInput} type="file" accept=".xlsx" disabled={reading || saving} onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            void selectFile(file);
          }} />
        </div>
        {reading && <p role="status">Reading workbook…</p>}
        {preview && workbook && (
          <>
            <p role="status" className="break-words font-medium">{workbook.name} · {preview.rows.length} {preview.rows.length === 1 ? 'row' : 'rows'} · {preview.issueCount} with errors</p>
            {preview.issueCount > 0 && <p className="text-red-800">Fix the rows below in Excel, then select the workbook again. Every row must pass before you can import.</p>}
            <div className="max-h-80 overflow-auto rounded-lg border border-slate-200">
              <table aria-label="Excel import preview" className="w-full min-w-[34rem] text-left text-sm">
                <thead className="sticky top-0 bg-slate-50 text-slate-700">
                  <tr>{['Row', 'Medicine', 'Opening stock', 'Status'].map((heading) => (
                    <th key={heading} scope="col" className="px-3 py-2">{heading}</th>
                  ))}</tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {preview.rows.map(({ row, name, errors, entry }) => {
                    const { medicine, opening } = entry;
                    const batch = opening?.batch;
                    return (
                      <tr key={row} className="align-top">
                        <th scope="row" className="px-3 py-2 font-medium">{row}</th>
                        <td className="px-3 py-2 [overflow-wrap:anywhere]">
                          <details>
                            <summary className="cursor-pointer font-semibold">{[name, medicine.strength].filter(Boolean).join(' · ') || 'Unnamed item'}</summary>
                            <dl className="mt-1 grid gap-x-2 text-xs text-slate-600">
                              {Object.entries(medicine).filter(([key, value]) => key !== 'brandName' && key !== 'strength' && value !== '').map(([key, value]) => (
                                <div key={key}><dt className="inline font-medium">{stockImportColumns[key as keyof typeof medicine]} </dt><dd className="inline">{key === 'packOnly' ? (value ? 'No' : 'Yes') : value}</dd></div>
                              ))}
                            </dl>
                          </details>
                        </td>
                        <td className="px-3 py-2 [overflow-wrap:anywhere]">
                          {opening && batch && 'batchNumber' in batch ? (
                            <details>
                              <summary className="cursor-pointer">{opening.quantityBaseUnits} × {medicine.baseUnitLabel} · {opening.sectionCode}</summary>
                              <p className="mt-1 text-xs text-slate-600">
                                Batch {batch.batchNumber} · Expires {batch.expiryMonth ?? batch.expiryDate}
                                {batch.manufactureDate && <> · Manufactured {batch.manufactureDate}</>}
                              </p>
                              <p className="text-xs text-slate-600">Per pack · MRP {formatPaise(batch.mrpPaisePerPack)} · Selling price {formatPaise(batch.saleRatePaisePerPack)} · Cost {formatPaise(batch.purchaseRatePaisePerPack)}</p>
                            </details>
                          ) : 'Catalogue only'}
                        </td>
                        <td className="max-w-72 px-3 py-2 [overflow-wrap:anywhere]">
                          {errors.length ? <ul className="space-y-1 text-red-800">{errors.map((message) => <li key={message}>{message}</li>)}</ul> : 'Ready'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
        {error && <p role="alert" className="whitespace-pre-line rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="button" onClick={() => void commit()} disabled={!preview || preview.issueCount > 0 || reading || saving}>
            {saving ? 'Importing…' : preview ? 'Import ' + preview.rows.length + (preview.rows.length === 1 ? ' item' : ' items') : 'Import items'}
          </Button>
        </div>
      </div>
    </ModalDialog>
  );
}
