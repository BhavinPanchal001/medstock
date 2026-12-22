import { useEffect, useState, useSyncExternalStore } from 'react';
import { Printer } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card } from '@/components/ui/Primitives';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { api, showError } from '@/services/api';
import {
  available,
  connect,
  printerState,
  printReceipt,
  subscribe,
  type Mode,
} from '@/services/printer';
import { receiptText } from '@/utils/receipt';

const modes: Record<Mode, string> = {
  browser: 'Browser / system printer',
  usb: 'USB',
  bluetooth: 'Bluetooth LE',
  serial: 'Serial / Bluetooth COM',
  network: 'Network (LAN)',
};

export function PrinterSettings() {
  const { settings, storeProfile } = usePharmacyStore((s) => s.snapshot);
  const save = usePharmacyStore((s) => s.updateSettings);
  const active = useSyncExternalStore(subscribe, printerState);
  const [mode, setMode] = useState(active.mode);
  const [baud, setBaud] = useState(9600);
  const [width, setWidth] = useState(settings.thermalPaperWidth);
  const [target, setTarget] = useState<{ host: string; port: number } | null>();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (mode === 'network')
      api<{ target: typeof target }>('/printer')
        .then((r) => setTarget(r.target))
        .catch(showError);
  }, [mode]);
  const ready =
    active.mode === mode && (mode === 'browser' || (mode === 'network' ? !!target : !!active.name));
  const sample = { profile: storeProfile, settings: { ...settings, thermalPaperWidth: width } };
  async function saveWidth() {
    setSaving(true);
    try {
      await save(sample.settings);
      toast.success('Paper width saved for this store.');
    } catch (error) {
      showError(error);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Card className="p-4 sm:p-5 space-y-4">
      <h3 className="flex items-center gap-2 font-bold text-ink">
        <Printer size={18} /> Thermal printer
      </h3>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="space-y-3 text-sm">
          <label className="block font-medium">
            Connection on this till
            <select
              className="counter-input mt-1 w-full"
              value={mode}
              disabled={active.busy}
              onChange={(e) => setMode(e.target.value as Mode)}
            >
              {Object.entries(modes).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          {mode === 'serial' && (
            <label className="block">
              Baud rate
              <select
                className="counter-input ml-2"
                disabled={!!active.name && active.mode === 'serial'}
                value={baud}
                onChange={(e) => setBaud(Number(e.target.value))}
              >
                {[4800, 9600, 19200, 38400, 57600, 115200].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          )}
          <p className="text-xs text-muted" role="status">
            Active · {modes[active.mode]}{' '}
            {active.name ||
              (active.mode !== 'browser' && active.mode !== 'network' ? '(disconnected)' : '')}
          </p>
          <p className="text-xs text-muted">
            {!available(mode)
              ? 'This connection requires a supported browser on HTTPS or localhost. Use the system printer instead.'
              : mode === 'browser'
                ? 'Choose the matching roll size, no margins and 100% scale in the print dialog.'
                : mode === 'network'
                  ? target === undefined
                    ? 'Checking server…'
                    : target
                      ? target.host + ':' + target.port
                      : 'Configure this store’s printer on the server.'
                  : 'Choose an ESC/POS printer. Reconnect after reloading the page.'}
          </p>
          {!ready && (
            <Button
              variant="outline"
              disabled={active.busy || !available(mode) || (mode === 'network' && !target)}
              onClick={() => connect(mode, baud).catch(showError)}
            >
              {mode === 'browser'
                ? 'Use system printer'
                : mode === 'network'
                  ? 'Use network printer'
                  : 'Connect printer'}
            </Button>
          )}
          {active.mode !== 'browser' && (
            <Button
              variant="outline"
              disabled={active.busy}
              onClick={() =>
                connect('browser', baud)
                  .then(() => setMode('browser'))
                  .catch(showError)
              }
            >
              Disconnect
            </Button>
          )}
          <fieldset className="space-y-2 border-t border-border pt-3">
            <legend className="font-medium">Store paper width</legend>
            {(['58mm', '80mm'] as const).map((w) => (
              <label key={w} className="flex items-center gap-2">
                <input type="radio" name="paper" checked={width === w} onChange={() => setWidth(w)} />
                {w} · {w === '58mm' ? 32 : 48} columns
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button disabled={saving || width === settings.thermalPaperWidth} onClick={saveWidth}>
              Save paper width
            </Button>
            <Button
              variant="outline"
              disabled={!ready || active.busy}
              onClick={() => printReceipt(sample)}
            >
              Test print
            </Button>
          </div>
        </div>
        <div className="rounded-xl bg-surface-alt p-3 overflow-auto">
          <p className="mb-3 text-center text-xs font-semibold text-muted">Receipt preview</p>
          <pre className="thermal-paper mx-auto shadow-sm" data-width={width}>
            {receiptText(sample)}
          </pre>
        </div>
      </div>
    </Card>
  );
}
