import { api } from '@/services/api';
import { useEffect, useRef, useState } from 'react';
import { ImagePlus, RotateCcw, RotateCw, Upload } from 'lucide-react';
import { Button, Input, SelectDropdown } from '@/components/ui/Primitives';
import { lineWarnings, quantityWarning } from '@/services/scanReview';
import { billOrientation, readBillImage, recognizeBill, recognizeBillTable, straightenBill, type ImagePoint } from '@/services/purchaseBillImage';
import type { PurchaseTableLayout } from '@/services/purchaseBillTable';
import { parsePurchaseBillText, type ScannedPurchaseBill } from '@/services/purchaseBillText';

const cornerNames = ['top left', 'top right', 'bottom right', 'bottom left'];

export function PurchaseBillScan({ onReview, rowTarget, original }: {
  onReview: (bill: ScannedPurchaseBill, photo: string, file: File | null) => void;
  rowTarget?: string;
  original?: File | null;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<File | null>(original ?? null);
  const [rotation, setRotation] = useState<number | null>(null);
  const [orienting, setOrienting] = useState(Boolean(original));
  const [corners, setCorners] = useState<ImagePoint[]>([]);
  const [source, setSource] = useState<HTMLCanvasElement | null>(null);
  const [text, setText] = useState('');
  const [recognizedBill, setRecognizedBill] = useState<ScannedPurchaseBill | null>(null);
  const [geminiReviewPhoto, setGeminiReviewPhoto] = useState('');
  const [geminiUpload, setGeminiUpload] = useState<{ photo: Blob; preview: string } | null>(null);
  const [scanMode, setScanMode] = useState<PurchaseTableLayout | 'gemini' | ''>('gemini');
  const [tableRowCount, setTableRowCount] = useState('');
  const [reading, setBusy] = useState(false);
  const busy = reading || orienting;
  const [error, setError] = useState('');
  const preview = useRef<HTMLCanvasElement>(null);
  const extracted = recognizedBill ?? (text ? parsePurchaseBillText(text) : null);
  const useGemini = scanMode === 'gemini';
  const tableLayout = scanMode === 'parita' || scanMode === 'deep' ? scanMode : '';
  const rowCount = Number(tableRowCount);
  const validRowCount = Number.isInteger(rowCount) && rowCount >= 1 && rowCount <= 80;

  useEffect(() => {
    if (!photo) return;
    let active = true;
    readBillImage(photo, rotation ?? 0).then(async (canvas) => {
      if (!active) return;
      if (rotation === null) {
        const angle = await billOrientation(canvas).catch(() => 0);
        if (!active) return;
        if (angle) {
          setRotation(angle);
          return;
        }
      }
      if (!active) return;
      setSource(canvas);
      if (preview.current) {
        preview.current.width = canvas.width;
        preview.current.height = canvas.height;
        preview.current.getContext('2d')?.drawImage(canvas, 0, 0);
      }
      setOrienting(false);
    }).catch(() => {
      if (active) {
        setOrienting(false);
        setError('This photo could not be opened. Choose a JPEG or PNG image.');
      }
    });
    return () => { active = false; };
  }, [photo, rotation]);

  function rotate(amount: number) {
    setOrienting(true);
    setGeminiUpload(null);
    setCorners([]);
    setSource(null);
    setText('');
    setRecognizedBill(null);
    setRotation((current) => ((current ?? 0) + amount + 360) % 360);
  }

  async function scan() {
    if (!source) return;
    setBusy(true);
    setError('');
    try {
      if (useGemini && photo) {
        setRecognizedBill(null);
        setText('');
        if (!geminiUpload) {
          const view = straightenBill(source, corners);
          const upload = await new Promise<Blob | null>((resolve) => view.toBlob(resolve, 'image/jpeg', .96));
          if (!upload) throw new Error('The selected bill area could not be prepared.');
          setGeminiUpload({ photo: upload, preview: view.toDataURL('image/jpeg', .85) });
          return;
        }
        const bill=await api<ScannedPurchaseBill>('/purchase-bill/gemini','POST',geminiUpload.photo);
        if (!Array.isArray(bill.lines)) throw Error('Invalid scan response');
        if (!bill.lines.length) throw Error('No medicine rows found. Include the table headings and try again.');
        if (rowTarget && bill.lines.length !== 1) throw Error('Select exactly one medicine row and try again.');
        setRecognizedBill(bill);
        setGeminiReviewPhoto(geminiUpload.preview);
        return;
      }
      if (tableLayout) {
        const lines = await recognizeBillTable(source, corners, tableLayout, rowCount);
        if (!lines.some((line) => line.description && (line.batch || line.rate || line.expiry))) {
          setError('The table could not be read. Check the supplier layout and corners, then try again.');
          return;
        }
        const header = extracted ?? parsePurchaseBillText('');
        const supplier = tableLayout === 'parita' ? 'Parita Distributors' : 'Deep Distributors';
        setRecognizedBill({ ...header, supplier, lines });
        return;
      }
      const recognized = await recognizeBill(straightenBill(source, corners),
        photo && !corners.length ? () => readBillImage(photo, rotation ?? 0, 4000) : undefined);
      if (!recognized.text.trim()) setError('No text was detected. Try a closer photo with the full bill in view.');

      setRecognizedBill(recognized.bill);
      setText(recognized.text);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The scan could not run. Try another photo.');
    } finally {
      setBusy(false);
    }
  }

  const handleFileSelected = (file: File | null) => {
    if (!file || file === photo) return;
    setOrienting(true);
    setPhoto(file);
    setRotation(null);
    setCorners([]);
    setSource(null);
    setText('');
    setRecognizedBill(null);
    setGeminiReviewPhoto('');
    setGeminiUpload(null);
    setError('');
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <span className="block text-xs font-semibold text-[#64748B]">Invoice photo</span>
        <input
          ref={fileInputRef}
          type="file"
          aria-label="Invoice photo"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          className="sr-only"
          onChange={(event) => handleFileSelected(event.target.files?.[0] ?? null)}
        />
        <div
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            if (busy) return;
            const dropped = event.dataTransfer.files?.[0] ?? null;
            if (dropped) handleFileSelected(dropped);
          }}
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-3.5 transition-colors hover:border-[#0F766E]/60"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[#CCFBF1] text-[#0F766E]">
              <ImagePlus className="size-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[#172B36]">
                {photo ? photo.name : 'Upload supplier invoice photo'}
              </p>
              <p className="text-xs text-[#64748B]">
                {photo
                  ? `${(photo.size / 1024).toFixed(0)} KB · Click to replace`
                  : 'JPG, PNG, or WebP · Drag & drop or browse'}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="shrink-0"
          >
            <Upload className="size-4" />
            {photo ? 'Change photo' : 'Choose photo'}
          </Button>
        </div>
      </div>
      {rowTarget && <p className="text-sm font-medium">Rescanning {rowTarget}. Mark the four corners of just this row clockwise, starting at the top left, or upload a close-up of one row.</p>}
      {orienting && <p role="status">Checking photo orientation on this device…</p>}
      {photo && (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1 text-sm font-medium text-slate-600">
              <span>Scan mode</span>
              <SelectDropdown
                aria-label="Scan mode"
                value={scanMode}
                disabled={busy}
                wrapperClassName="w-full"
                options={[
                  { value: 'gemini', label: 'Gemini Hydrogen (cloud scan)' },
                  { value: '', label: 'Full bill (automatic) · local OCR' },
                  { value: 'parita', label: 'Parita Distributors table' },
                  { value: 'deep', label: 'Deep Distributors table' },
                ]}
                onChange={(val) => {
                  const next = val as typeof scanMode;
                  setScanMode(next);
                  setCorners([]);
                  setGeminiUpload(null);
                  setRecognizedBill(null);
                  setGeminiReviewPhoto('');
                  setText('');
                  setError('');
                }}
              />
            </label>
            {tableLayout && <Input label="Printed medicine rows" type="number" min="1" max="80" step="1" disabled={busy}
              value={tableRowCount} onChange={(event) => { setTableRowCount(event.target.value); setRecognizedBill(null); }} />}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => rotate(-90)}><RotateCcw className="size-4" /> Rotate left</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => rotate(90)}><RotateCw className="size-4" /> Rotate right</Button>
            <Button size="sm" variant="outline" disabled={busy || !corners.length} onClick={() => {
              setCorners([]);
              setRecognizedBill(null); setText('');
              setGeminiUpload(null);
            }}>Clear corners</Button>
          </div>
          <p className="text-sm text-slate-600">{useGemini
            ? rowTarget ? 'Preview the selected row and confirm before sending it to Gemini.' : 'Gemini is the default. Mark the table including column headings clockwise from the top left, or choose a redacted photo. Check the orientation. Nothing is sent until you confirm.'
            : tableLayout
            ? 'Mark the four corners around the medicine rows clockwise from the top left. Include every column and any bonus rows. Leave out the column headings and totals.'
            : 'The scanner can rotate the photo and straighten the text. If the bill fills only part of the photo, mark its four corners clockwise.'}
            {' '}{corners.length > 0 && (corners.length < 4 ? `Next corner: ${cornerNames[corners.length]}.` : 'Four corners selected.')}
          </p>
          <div className="relative mx-auto w-fit max-w-full overflow-hidden rounded-lg border border-slate-200">
            <canvas ref={preview} aria-label="Invoice photo preview" className="block max-h-[50vh] max-w-full cursor-crosshair object-contain"
              onClick={(event) => {
                if (busy || !source || corners.length === 4) return;
                const bounds = event.currentTarget.getBoundingClientRect();
                setGeminiUpload(null);
                setRecognizedBill(null); setText('');
                setCorners((current) => [...current, { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height }]);
              }} />
            {corners.map(({ x, y }, index) => (
              <span key={index} aria-hidden="true" className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-teal-600 text-center text-xs text-white"
                style={{ left: `${x * 100}%`, top: `${y * 100}%` }}>{index + 1}</span>
            ))}
          </div>
          {useGemini && geminiUpload && (
            <figure className="space-y-2">
              <figcaption className="text-sm font-medium text-slate-700">Photo to be sent to Google</figcaption>
              <img src={geminiUpload.preview} alt="Selected Gemini upload" className="max-h-[40vh] w-full rounded-lg border object-contain" />
              <p className="text-sm text-slate-600">Check that contact, tax registration and bank details are hidden before sending.</p>
            </figure>
          )}
          <Button onClick={scan} disabled={busy || !source || (!!rowTarget && photo === original && corners.length !== 4) || (tableLayout ? !validRowCount || corners.length !== 4 : corners.length > 0 && corners.length < 4)}>
            {orienting ? 'Preparing photo…' : busy ? 'Reading photo…' : useGemini ? geminiUpload ? 'Send redacted photo to Gemini' : 'Preview Gemini upload' : tableLayout ? 'Read medicine table' : text ? 'Read bill again' : 'Read bill'}
          </Button>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {error && useGemini && !rowTarget && <Button variant="outline" onClick={() => {
        setScanMode(''); setGeminiUpload(null); setError(''); setCorners([]);
      }}>Switch to local OCR</Button>}
      {(text || extracted) && (
        <div className="space-y-2">
          <p role="status" className={extracted?.lines.length ? 'text-sm text-slate-700' : 'text-sm text-red-700'}>
            {extracted?.lines.length
              ? `${extracted.lines.length} candidate medicine lines found. Check them against the bill.`
              : 'No medicine lines could be read. Mark the bill corners or try a closer photo, then read it again.'}
          </p>
          {!useGemini && !tableLayout && extracted?.lines.some((line) => !line.rate || !line.mrp || !line.expiry || !line.batch) &&
            <p className="text-sm text-slate-700">For missing line details, choose the supplier’s table under Scan mode and scan the medicine rows.</p>}
          {text && !tableLayout && <>
            <label className="block text-sm font-semibold" htmlFor="purchase-scan-text">Recognized text</label>
            <textarea id="purchase-scan-text" rows={6} value={text} onChange={(event) => {
              setRecognizedBill(null);
              setText(event.target.value);
            }}
              className="w-full rounded-lg border border-slate-200 p-2 font-mono text-xs" />
          </>}
          {extracted && quantityWarning(extracted) && <p role="alert">{quantityWarning(extracted)}</p>}
          {rowTarget && extracted?.lines.length !== 1 && <p role="alert">Select a single medicine row to replace.</p>}
          {extracted?.lines.map((line, i) => {
            const warnings = lineWarnings(line);
            if (!rowTarget && !warnings.length) return null;
            return <div key={i} className="rounded-lg border border-amber-300 p-2 text-sm">
              <strong>{line.description || 'Row ' + (i + 1)}</strong>
              {rowTarget && <p>{[line.batch, line.expiry, line.paid && 'Qty ' + line.paid,
                line.rate && 'Rate ₹' + line.rate, line.mrp && 'MRP ₹' + line.mrp].filter(Boolean).join(' · ')}</p>}
              {warnings.map(warning => <p key={warning}>{warning}</p>)}
            </div>;
          })}
          <Button onClick={() => {
            if (extracted?.lines.length) onReview(extracted, useGemini ? geminiReviewPhoto : source?.toDataURL('image/jpeg', 0.85) ?? '', photo);
          }} disabled={busy || !extracted?.lines.length || (!!rowTarget && extracted.lines.length !== 1)}>{rowTarget ? 'Replace this row' : 'Review extracted fields'}</Button>
        </div>
      )}
    </div>
  );
}
