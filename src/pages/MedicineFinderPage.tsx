import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRightLeft,
  Ban,
  Check,
  LayoutGrid,
  ListChecks,
  MapPin,
  Package,
  Printer,
  QrCode,
  Search,
  ShoppingCart,
  X,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { VisualRackMap } from '@/components/rack/VisualRackMap';
import {
  Button,
  Card,
  EmptyState,
  ModalDialog,
  SelectDropdown,
  StatusBadge,
} from '@/components/ui/Primitives';
import { useDebounce } from '@/hooks/useDebounce';
import { getAllSections, getTotalAvailableUnits } from '@/services/pharmacySelectors';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { BatchLocation, Medicine } from '@/types/pharmacy';
import {
  cn,
  expiryLabel,
  formatDate,
  formatPaise,
  isBatchExpired,
} from '@/utils/formatters';

export function MedicineFinderPage() {
  const navigate = useNavigate();
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const finderQuery = usePharmacyStore((s) => s.finderQuery);
  const selectedFinderMedId = usePharmacyStore((s) => s.selectedFinderMedId);
  const setFinderFocus = usePharmacyStore((s) => s.setFinderFocus);
  const moveStock = usePharmacyStore((s) => s.moveStock);

  const [queryInput, setQueryInput] = useState(finderQuery || 'Dolo 650');
  const debouncedQuery = useDebounce(queryInput, 140);
  const [selectedSectionCode, setSelectedSectionCode] = useState<string | null>(null);
  const [pickingIds, setPickingIds] = useState<string[]>([]);
  const [pickingOpen, setPickingOpen] = useState(false);
  const [qrMed, setQrMed] = useState<Medicine | null>(null);
  const [transferTarget, setTransferTarget] = useState<{
    med: Medicine;
    loc: BatchLocation;
  } | null>(null);
  const [destSection, setDestSection] = useState('');
  const [moveQty, setMoveQty] = useState('');

  const now = useMemo(() => new Date(), []);
  const batchMap = useMemo(
    () => new Map(snapshot.batches.map((b) => [b.id, b])),
    [snapshot.batches],
  );
  const medMap = useMemo(
    () => new Map(snapshot.medicines.map((m) => [m.id, m])),
    [snapshot.medicines],
  );
  const allSections = useMemo(() => getAllSections(snapshot.racks), [snapshot.racks]);

  const matches = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return snapshot.medicines;
    return snapshot.medicines.filter(
      (m) =>
        m.brandName.toLowerCase().includes(q) ||
        m.genericSalt.toLowerCase().includes(q) ||
        m.barcode.toLowerCase().includes(q),
    );
  }, [snapshot.medicines, debouncedQuery]);

  const selectedMed =
    matches.find((m) => m.id === selectedFinderMedId) ?? matches[0] ?? null;

  const selectedLocs = useMemo(() => {
    if (!selectedMed) return [];
    return snapshot.locations.filter(
      (l) => l.medicineId === selectedMed.id && l.quantityBaseUnits > 0,
    );
  }, [snapshot.locations, selectedMed]);

  const highlightedSections = useMemo(
    () => new Set(selectedLocs.map((l) => l.sectionCode)),
    [selectedLocs],
  );

  const totalSellable = selectedLocs.reduce((sum, l) => {
    const b = batchMap.get(l.batchId);
    if (!b || b.isQuarantined || isBatchExpired(b, now)) return sum;
    return sum + l.quantityBaseUnits;
  }, 0);

  const uniqueSections = [...highlightedSections];

  const openTransfer = (med: Medicine, loc: BatchLocation) => {
    const firstOther = allSections.find((s) => s.code !== loc.sectionCode)?.code ?? '';
    setDestSection(firstOther);
    setMoveQty(loc.quantityBaseUnits.toString());
    setTransferTarget({ med, loc });
  };

  return (
    <div className="space-y-4">
      {/* Search + Quick Samples */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={queryInput}
              onChange={(e) => {
                setQueryInput(e.target.value);
                setFinderFocus('', e.target.value);
              }}
              placeholder="Search brand, salt, or barcode..."
              className="w-full h-11 sm:h-10 pl-9 pr-10 rounded-lg border border-[#E2E8F0] bg-white text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#0F766E]/30 focus:border-[#0F766E]"
            />
            {queryInput && (
              <button
                type="button"
                aria-label="Clear medicine search"
                onClick={() => {
                  setQueryInput('');
                  setFinderFocus('', '');
                }}
                className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-[#64748B] hover:text-[#172B36] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          {pickingIds.length > 0 && (
            <Button onClick={() => setPickingOpen(true)}>
              <ListChecks className="w-4 h-4" />
              Picking List ({pickingIds.length})
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[#64748B]">Quick lookup:</span>
          {['Dolo 650', 'Pan 40', 'Vitamin C', 'Cetirizine 10 mg'].map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => {
                setQueryInput(sample);
                setFinderFocus('', sample);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#CCFBF1]/50 dark:hover:bg-teal-950/50 hover:border-[#0F766E]/40 text-xs font-semibold text-[#172B36] cursor-pointer"
            >
              <Zap className="w-3 h-3 text-[#0F766E]" />
              {sample}
            </button>
          ))}
        </div>
      </Card>

      {/* Matches & Selected Medicine */}
      {matches.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching medicines"
          description={`No medicines matched "${queryInput}". Try searching by brand, salt, or barcode.`}
        />
      ) : (
        <>
          {matches.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {matches.slice(0, 10).map((m) => {
                const avail = getTotalAvailableUnits(snapshot, m.id, now);
                const active = selectedMed?.id === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setFinderFocus(m.id)}
                    className={cn(
                      'px-3 py-1.5 rounded-lg border text-xs font-semibold shrink-0 cursor-pointer transition-colors',
                      active
                        ? 'bg-[#CCFBF1] border-[#0F766E] text-[#0F766E]'
                        : 'bg-white border-[#E2E8F0] text-[#172B36] hover:bg-[#F8FAFC]',
                    )}
                  >
                    {m.brandName} ({avail})
                  </button>
                );
              })}
            </div>
          )}

          {selectedMed && (
            <Card className="p-4 sm:p-5 space-y-4">
              {/* Prominent Rack Location Highlight */}
              <div className="rounded-xl border border-[#0F766E]/25 dark:border-teal-700/50 bg-[#CCFBF1]/45 dark:bg-teal-950/40 p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[#0F766E] text-white flex items-center justify-center shrink-0">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#0F766E]">
                      Rack Location
                    </div>
                    <div className="text-sm sm:text-base font-bold text-[#172B36] truncate">
                      {uniqueSections.length > 0
                        ? uniqueSections.join(', ')
                        : 'No Rack Assigned'}
                    </div>
                  </div>
                </div>
                <StatusBadge
                  label={`${totalSellable} ${selectedMed.baseUnitLabel}s sellable`}
                  icon={Package}
                  tone={totalSellable > selectedMed.minStockUnits ? 'info' : 'warning'}
                />
              </div>

              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold text-[#172B36]">
                    {selectedMed.brandName}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#64748B] break-words">
                    {selectedMed.genericSalt} • {selectedMed.manufacturer} • Barcode{' '}
                    {selectedMed.barcode}
                  </p>
                </div>
              </div>

              {selectedLocs.length === 0 ? (
                <p className="text-sm font-semibold text-[#DC2626]">
                  No physical stock in any rack section.
                </p>
              ) : (
                <div className="space-y-2">
                  {selectedLocs.map((loc) => {
                    const batch = batchMap.get(loc.batchId);
                    const blocked =
                      !batch || batch.isQuarantined || isBatchExpired(batch, now);
                    return (
                      <div
                        key={loc.id}
                        className="p-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="px-2.5 py-1.5 rounded-lg bg-[#CCFBF1] text-[#0F766E] font-bold text-xs shrink-0">
                            {loc.sectionCode}
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[#172B36]">
                              Batch {batch?.batchNumber ?? '-'} • {loc.quantityBaseUnits}{' '}
                              {selectedMed.baseUnitLabel}s
                            </div>
                            {batch && (
                              <div className="text-xs text-[#64748B]">
                                Exp {formatDate(batch.expiryDate)} (
                                {expiryLabel(batch.expiryDate, now)}) • MRP{' '}
                                {formatPaise(batch.mrpPaisePerPack)}/{selectedMed.packUnitLabel}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {blocked && <StatusBadge label="Blocked" icon={Ban} tone="danger" compact />}
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openTransfer(selectedMed, loc)}
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" /> Move Rack
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                <Button onClick={() => navigate(`/billing?medicine=${encodeURIComponent(selectedMed.id)}`)}>
                  <ShoppingCart className="w-4 h-4" /> Bill This Medicine
                </Button>
                <Button
                  variant="outline"
                  onClick={() =>
                    setPickingIds((prev) =>
                      prev.includes(selectedMed.id)
                        ? prev.filter((id) => id !== selectedMed.id)
                        : [...prev, selectedMed.id],
                    )
                  }
                >
                  {pickingIds.includes(selectedMed.id) ? (
                    <>
                      <Check className="w-4 h-4 text-[#15803D]" /> In Picking List
                    </>
                  ) : (
                    <>
                      <ListChecks className="w-4 h-4" /> Add to Picking List
                    </>
                  )}
                </Button>
                <Button variant="outline" onClick={() => setQrMed(selectedMed)}>
                  <QrCode className="w-4 h-4" /> QR Label Preview
                </Button>
              </div>
            </Card>
          )}
        </>
      )}

      {/* Visual Rack Map */}
      <div className="space-y-2.5 pt-1">
        <div className="flex items-center gap-2">
          <LayoutGrid className="w-4 h-4 text-[#0F766E]" />
          <h3 className="text-base font-bold text-[#172B36]">
            {selectedMed
              ? `Visual Store Rack Map — Highlighting ${selectedMed.brandName}`
              : 'Visual Store Rack Map'}
          </h3>
        </div>
        <VisualRackMap
          racks={snapshot.racks}
          locations={snapshot.locations}
          highlightedSections={highlightedSections}
          selectedSectionCode={selectedSectionCode}
          onSelectSection={setSelectedSectionCode}
        />
      </div>

      {/* Clicked Section Stock */}
      {selectedSectionCode && (
        <Card className="p-4 space-y-2">
          <h4 className="text-sm font-bold text-[#172B36]">
            Section {selectedSectionCode} Stock
          </h4>
          {snapshot.locations.filter(
            (l) => l.sectionCode === selectedSectionCode && l.quantityBaseUnits > 0,
          ).length === 0 ? (
            <p className="text-xs text-[#64748B]">This rack section is currently empty.</p>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {snapshot.locations
                .filter((l) => l.sectionCode === selectedSectionCode && l.quantityBaseUnits > 0)
                .map((l) => {
                  const m = medMap.get(l.medicineId);
                  const b = batchMap.get(l.batchId);
                  const exp = b ? isBatchExpired(b, now) : false;
                  return (
                    <div key={l.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold">{m?.brandName ?? l.medicineId}</div>
                        <div className="text-xs text-[#64748B]">
                          Batch {b?.batchNumber ?? '-'} • Exp{' '}
                          {b ? formatDate(b.expiryDate) : '-'}
                        </div>
                      </div>
                      <StatusBadge
                        label={`${l.quantityBaseUnits} ${m?.baseUnitLabel ?? 'u'}`}
                        tone={exp ? 'danger' : 'info'}
                        compact
                      />
                    </div>
                  );
                })}
            </div>
          )}
        </Card>
      )}

      {/* QR Label Preview Modal */}
      <ModalDialog
        open={Boolean(qrMed)}
        onClose={() => setQrMed(null)}
        title="Mock Rack QR Label Preview"
        maxWidth="max-w-sm"
      >
        {qrMed && (
          <div className="space-y-4 text-center">
            <div className="p-5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] flex flex-col items-center gap-2">
              <QrCode className="w-24 h-24 text-[#172B36]" />
              <div className="text-base font-bold">{qrMed.brandName}</div>
              <div className="text-xs text-[#64748B]">{qrMed.genericSalt}</div>
              <StatusBadge
                label={`Rack ${
                  snapshot.locations.find((l) => l.medicineId === qrMed.id)?.sectionCode ??
                  'Unassigned'
                }`}
                icon={MapPin}
                tone="info"
              />
              <div className="text-xs text-[#64748B]">Barcode: {qrMed.barcode}</div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setQrMed(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  setQrMed(null);
                  toast.info('Demo preview only — label printer integration deferred.');
                }}
              >
                <Printer className="w-4 h-4" /> Print Label (Demo)
              </Button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Rack Transfer Modal */}
      <ModalDialog
        open={Boolean(transferTarget)}
        onClose={() => setTransferTarget(null)}
        title={transferTarget ? `Move ${transferTarget.med.brandName}` : 'Move Stock'}
        maxWidth="max-w-md"
      >
        {transferTarget && (
          <div className="space-y-4">
            <p className="text-xs text-[#64748B]">
              From <strong>{transferTarget.loc.sectionCode}</strong> (
              {transferTarget.loc.quantityBaseUnits} {transferTarget.med.baseUnitLabel}s available)
            </p>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#64748B]">Destination Section</span>
              <SelectDropdown
                aria-label="Destination Section"
                value={destSection}
                onChange={setDestSection}
                wrapperClassName="w-full"
                options={allSections
                  .filter((s) => s.code !== transferTarget.loc.sectionCode)
                  .map((s) => ({
                    value: s.code,
                    label: `${s.code} (${s.label})`,
                  }))}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#64748B]">
                Quantity ({transferTarget.med.baseUnitLabel}s)
              </span>
              <input
                type="number"
                min={1}
                max={transferTarget.loc.quantityBaseUnits}
                value={moveQty}
                onChange={(e) => setMoveQty(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#E2E8F0] bg-white text-sm"
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setTransferTarget(null)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  const q = Number(moveQty);
                  if (!Number.isSafeInteger(q) || q <= 0 || q > transferTarget.loc.quantityBaseUnits) {
                    toast.error('Enter a valid quantity within available stock.');
                    return;
                  }
                  try {
                    moveStock({
                      batchId: transferTarget.loc.batchId,
                      fromSectionCode: transferTarget.loc.sectionCode,
                      toSectionCode: destSection,
                      quantityBaseUnits: q,
                    });
                    setTransferTarget(null);
                    toast.success(`Moved ${q} units to ${destSection}.`);
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : 'The move could not be saved.');
                  }
                }}
              >
                Confirm Transfer
              </Button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Picking List Modal */}
      <ModalDialog
        open={pickingOpen}
        onClose={() => setPickingOpen(false)}
        title="Bill Picking List"
      >
        <div className="space-y-3">
          {pickingIds.map((id) => {
            const m = medMap.get(id);
            const locsText = snapshot.locations
              .filter((l) => l.medicineId === id && l.quantityBaseUnits > 0)
              .map((l) => `${l.sectionCode} (${l.quantityBaseUnits})`)
              .join(', ');
            return (
              <div
                key={id}
                className="p-3 rounded-lg border border-[#E2E8F0] flex items-center justify-between gap-2"
              >
                <div>
                  <div className="text-sm font-bold">{m?.brandName ?? id}</div>
                  <div className="text-xs text-[#64748B]">{locsText || 'Out of stock'}</div>
                </div>
                <MapPin className="w-4 h-4 text-[#0F766E] shrink-0" />
              </div>
            );
          })}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              onClick={() => {
                setPickingIds([]);
                setPickingOpen(false);
              }}
            >
              Clear List
            </Button>
            <Button onClick={() => setPickingOpen(false)}>Done</Button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
