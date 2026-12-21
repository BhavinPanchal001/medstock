import { showError } from '@/services/api';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRightLeft, MapPin, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { VisualRackMap } from '@/components/rack/VisualRackMap';
import { CreateRackForm } from '@/components/receiving/SetupForms';
import {
  Button,
  Card,
  Input,
  ModalDialog,
  SectionHeader,
  SelectDropdown,
  StatusBadge,
} from '@/components/ui/Primitives';
import { getAllSections, REVIEW_SECTION } from '@/services/pharmacySelectors';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { BatchLocation } from '@/types/pharmacy';
import { formatDate, isBatchExpired } from '@/utils/formatters';

export function RackManagementPage() {
  const navigate = useNavigate();
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const storedSection = usePharmacyStore((s) => s.selectedRackSection);
  const setStoredSection = usePharmacyStore((s) => s.setSelectedRackSection);
  const [params, setParams] = useSearchParams();
  const selectedRackSection = params.get('section') ?? storedSection;
  function setSelectedRackSection(code: string) {
    setStoredSection(code);
    setParams({ section: code }, { replace: true });
  }
  const upsertRack = usePharmacyStore((s) => s.upsertRack);
  const moveStock = usePharmacyStore((s) => s.moveStock);

  const [rackModalOpen, setRackModalOpen] = useState(false);
  const [createRackOpen, setCreateRackOpen] = useState(false);
  const [rackCode, setRackCode] = useState('');
  const [rackName, setRackName] = useState('');
  const [rackDesc, setRackDesc] = useState('');

  const [moveTarget, setMoveTarget] = useState<{
    loc: BatchLocation;
    medName: string;
  } | null>(null);
  const [destSection, setDestSection] = useState('');
  const [moveQty, setMoveQty] = useState('');

  const [now] = useState(() => new Date());
  const medMap = useMemo(() => new Map(snapshot.medicines.map((m) => [m.id, m])), [snapshot.medicines]);
  const batchMap = useMemo(() => new Map(snapshot.batches.map((b) => [b.id, b])), [snapshot.batches]);
  const allSections = useMemo(() => getAllSections(snapshot.racks), [snapshot.racks]);

  const sectionItems = useMemo(
    () =>
      snapshot.locations.filter((l) => l.sectionCode === selectedRackSection && l.quantityBaseUnits > 0),
    [snapshot.locations, selectedRackSection],
  );

  return (
    <div className="space-y-4">
      <Button variant="outline" size="sm" onClick={() => navigate('/inventory')}>
        <ArrowLeft className="w-4 h-4" /> Back to Stock
      </Button>
      <SectionHeader
        title="Rack & Shelf Layout"
        subtitle="Click any section cell to inspect stock or move units between racks"
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setRackCode('');
                setRackName('');
                setRackDesc('');
                setRackModalOpen(true);
              }}
            >
              Edit rack details
            </Button>
            <Button onClick={() => setCreateRackOpen(true)}>
              <Plus className="size-4" /> Create rack
            </Button>
          </div>
        }
      />

      <VisualRackMap
        racks={snapshot.racks}
        locations={snapshot.locations}
        highlightedSections={new Set()}
        selectedSectionCode={selectedRackSection}
        onSelectSection={setSelectedRackSection}
      />

      {snapshot.locations.some(l => l.sectionCode === 'UNASSIGNED' && l.quantityBaseUnits > 0) && (
        <Button variant="outline" onClick={() => setSelectedRackSection('UNASSIGNED')}>Unassigned stock</Button>
      )}
      <Card className="p-4 space-y-3">
        <div className="flex items-center gap-2.5">
          <StatusBadge label={`Section ${selectedRackSection}`} icon={MapPin} tone="info" />
          <span className="text-xs font-semibold text-[#64748B]">
            {sectionItems.length} active batch entry(s)
          </span>
        </div>

        {sectionItems.length === 0 ? (
          <p className="text-sm text-[#64748B] py-4">No stock in this rack section.</p>
        ) : (
          <div className="space-y-2">
            {sectionItems.map((loc) => {
              const med = medMap.get(loc.medicineId);
              const batch = batchMap.get(loc.batchId);
              const blocked =
                loc.sectionCode === REVIEW_SECTION ||
                !batch ||
                batch.isQuarantined ||
                batch.returnedToSupplier ||
                isBatchExpired(batch, now);
              return (
                <div
                  key={loc.id}
                  className="p-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-sm font-bold text-[#172B36]">
                      {med?.brandName ?? loc.medicineId}
                    </div>
                    <div className="text-xs text-[#64748B]">
                      Batch {batch?.batchNumber ?? '-'} • Exp{' '}
                      {batch ? formatDate(batch.expiryDate) : '-'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      label={`${loc.quantityBaseUnits} ${med?.baseUnitLabel ?? 'u'}`}
                      tone={blocked ? 'danger' : 'success'}
                      compact
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const firstOther =
                          allSections.find((s) => s.code !== loc.sectionCode)?.code ?? '';
                        setDestSection(firstOther);
                        setMoveQty(loc.quantityBaseUnits.toString());
                        setMoveTarget({ loc, medName: med?.brandName ?? loc.medicineId });
                      }}
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" /> Move
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <ModalDialog open={createRackOpen} onClose={() => setCreateRackOpen(false)} title="Create rack">
        <CreateRackForm
          onCancel={() => setCreateRackOpen(false)}
          onSave={(rack) => {
            setSelectedRackSection(`${rack.code}-01-01`);
            setCreateRackOpen(false);
          }}
        />
      </ModalDialog>

      {/* Edit rack details */}
      <ModalDialog
        open={rackModalOpen}
        onClose={() => setRackModalOpen(false)}
        title="Edit rack details"
        maxWidth="max-w-md"
      >
        <div className="space-y-3">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-[#64748B]">Rack</span>
            <SelectDropdown
              aria-label="Rack"
              value={rackCode}
              wrapperClassName="w-full"
              onChange={(code) => {
                setRackCode(code);
                const existing = snapshot.racks.find((r) => r.code === code);
                if (existing) {
                  setRackName(existing.name);
                  setRackDesc(existing.description);
                }
              }}
              options={[
                { value: '', label: 'Select rack' },
                ...snapshot.racks.map((r) => ({
                  value: r.code,
                  label: `Rack ${r.code} — ${r.name}`,
                })),
              ]}
            />
          </label>
          <Input
            label="Rack Name"
            value={rackName}
            onChange={(e) => setRackName(e.target.value)}
            placeholder="Rack D — Cold Chain / Syrups"
          />
          <Input
            label="Description"
            value={rackDesc}
            onChange={(e) => setRackDesc(e.target.value)}
            placeholder="Categories stored in this rack"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setRackModalOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                try {
                  const existing = snapshot.racks.find((r) => r.code === rackCode);
                  if (!existing || !rackName.trim()) {
                    toast.error('Select a rack and enter its name.');
                    return;
                  }
                  await upsertRack({
                    ...existing,
                    name: rackName.trim(),
                    description: rackDesc.trim(),
                  });
                  setRackModalOpen(false);
                  toast.success(`Rack ${rackCode.trim().toUpperCase()} saved.`);
                } catch (error) {
                  showError(error);
                }
              }}
            >
              Save Rack
            </Button>
          </div>
        </div>
      </ModalDialog>

      {/* Move Stock Modal */}
      <ModalDialog
        open={Boolean(moveTarget)}
        onClose={() => setMoveTarget(null)}
        title={moveTarget ? `Move ${moveTarget.medName}` : 'Move Stock'}
        maxWidth="max-w-md"
      >
        {moveTarget && (
          <div className="space-y-4">
            <p className="text-xs text-[#64748B]">
              From <strong>{moveTarget.loc.sectionCode}</strong> ({moveTarget.loc.quantityBaseUnits}{' '}
              units)
            </p>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#64748B]">Destination Section</span>
              <SelectDropdown
                aria-label="Destination Section"
                value={destSection}
                onChange={setDestSection}
                wrapperClassName="w-full"
                options={allSections
                  .filter((s) => s.code !== moveTarget.loc.sectionCode)
                  .map((s) => ({
                    value: s.code,
                    label: s.code,
                  }))}
              />
            </label>
            <Input
              label="Units to Move"
              type="number"
              min={1}
              max={moveTarget.loc.quantityBaseUnits}
              value={moveQty}
              onChange={(e) => setMoveQty(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setMoveTarget(null)}>
                Cancel
              </Button>
              <Button
                onClick={async () => {
                  const q = Number(moveQty);
                  if (!Number.isSafeInteger(q) || q <= 0 || q > moveTarget.loc.quantityBaseUnits) {
                    toast.error('Invalid move quantity.');
                    return;
                  }
                  try {
                    await moveStock({
                      batchId: moveTarget.loc.batchId,
                      fromSectionCode: moveTarget.loc.sectionCode,
                      toSectionCode: destSection,
                      quantityBaseUnits: q,
                    });
                    setMoveTarget(null);
                    setSelectedRackSection(destSection);
                    toast.success(`Moved ${q} units to ${destSection}.`);
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : 'The move could not be saved.');
                  }
                }}
              >
                Confirm Move
              </Button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
