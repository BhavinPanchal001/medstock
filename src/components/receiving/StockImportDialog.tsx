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
          <p className="text-slate-700">Add one new medicine per row on the Items sheet. Leave the batch and stock fields blank for a catalogue item with zero stock.</p>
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
                                <div key={key}><dt className="inline font-medium">{stockImportColumns[key as keyof typeof medicine]} </dt><dd className="inline">{value}</dd></div>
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
