import { showError } from '@/services/api';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, CalendarX2, RotateCcw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  Card,
  EmptyState,
  Input,
  ModalDialog,
  SelectDropdown,
  StatusBadge,
} from '@/components/ui/Primitives';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { MedicineBatch } from '@/types/pharmacy';
import {
  cn,
  expiryLabel,
  formatDate,
  formatPaise,
  getExpiryBucket,
  isBatchExpired,
} from '@/utils/formatters';

export function ExpiryPage() {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const bucketFilter = usePharmacyStore((s) => s.expiryFilterBucket);
  const setBucketFilter = usePharmacyStore((s) => s.setExpiryFilterBucket);
  const quarantineBatch = usePharmacyStore((s) => s.quarantineBatch);
  const returnExpiredBatchToSupplier = usePharmacyStore((s) => s.returnExpiredBatchToSupplier);

  const [supplierFilter, setSupplierFilter] = useState('all');
  const [returnTarget, setReturnTarget] = useState<{
    batch: MedicineBatch;
    medName: string;
    supplierName: string;
  } | null>(null);
  const [returnReason, setReturnReason] = useState('Expired / Near-Expiry Return');

  const [now] = useState(() => new Date());
  const medMap = useMemo(() => new Map(snapshot.medicines.map((m) => [m.id, m])), [snapshot.medicines]);
  const supMap = useMemo(() => new Map(snapshot.suppliers.map((s) => [s.id, s])), [snapshot.suppliers]);

  const filteredBatches = useMemo(() => {
    return snapshot.batches
      .filter((b) => {
        if (b.returnedToSupplier) return false;
        const qty = snapshot.locations
          .filter((l) => l.batchId === b.id)
          .reduce((s, l) => s + l.quantityBaseUnits, 0);
        if (qty <= 0) return false;
        if (supplierFilter !== 'all' && b.supplierId !== supplierFilter) return false;

        const bucket = getExpiryBucket(b, now);
        if (bucketFilter === 'expired') return bucket === 'expired';
        if (bucketFilter === 'within30') return bucket === 'within30';
        if (bucketFilter === '31to60') return bucket === 'days31to60';
        if (bucketFilter === '61to90') return bucket === 'days61to90';
        return bucket !== 'safe';
      })
      .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());
  }, [snapshot.batches, snapshot.locations, supplierFilter, bucketFilter, now]);

  const valueAtRiskPaise = useMemo(() => {
    let sum = 0;
    for (const b of filteredBatches) {
      const med = medMap.get(b.medicineId);
      if (!med) continue;
      const qty = snapshot.locations
        .filter((l) => l.batchId === b.id)
        .reduce((s, l) => s + l.quantityBaseUnits, 0);
      sum += Math.round((b.purchaseRatePaisePerPack / med.unitsPerPack) * qty);
    }
    return sum;
  }, [filteredBatches, medMap, snapshot.locations]);

  return (
    <div className="space-y-4">
      <Link className="text-sm font-semibold text-teal-700 hover:underline" to="/inventory">
        Back to stock
      </Link>
      <Card className="p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-semibold text-[#64748B]">Purchase Value at Risk (Filtered)</div>
          <div className="text-2xl font-bold text-[#DC2626]">{formatPaise(valueAtRiskPaise)}</div>
        </div>
        <label className="block w-full sm:w-72">
          <span className="block text-xs font-semibold text-[#64748B] mb-1">Filter by Supplier</span>
          <SelectDropdown
            aria-label="Filter by Supplier"
            value={supplierFilter}
            onChange={setSupplierFilter}
            wrapperClassName="w-full"
            options={[
              { value: 'all', label: 'All Suppliers' },
              ...snapshot.suppliers.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        </label>
      </Card>

      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 sm:flex-wrap sm:overflow-visible">
        {(
          [
            ['all', 'All <= 90 Days'],
            ['expired', 'Expired'],
            ['within30', '0–30 Days'],
            ['31to60', '31–60 Days'],
            ['61to90', '61–90 Days'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setBucketFilter(key)}
            className={cn(
              'min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap',
              bucketFilter === key
                ? 'bg-[#CCFBF1] border-[#0F766E] text-[#0F766E]'
                : 'bg-white border-[#E2E8F0] text-[#64748B]',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {filteredBatches.length === 0 ? (
        <EmptyState
          icon={CalendarX2}
          title="No batches in this expiry window"
          description="All active stock is outside the selected expiry filter."
        />
      ) : (
        <div className="space-y-3">
          {filteredBatches.map((b) => {
            const med = medMap.get(b.medicineId);
            const sup = supMap.get(b.supplierId);
            const locs = snapshot.locations.filter((l) => l.batchId === b.id && l.quantityBaseUnits > 0);
            const qty = locs.reduce((s, l) => s + l.quantityBaseUnits, 0);
            const exp = isBatchExpired(b, now);
            const risk = med ? Math.round((b.purchaseRatePaisePerPack / med.unitsPerPack) * qty) : 0;

            return (
              <Card key={b.id} className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-base font-bold text-[#172B36]">
                    {med?.brandName ?? b.medicineId}
                  </div>
                  <StatusBadge
                    label={expiryLabel(b.expiryDate, now)}
                    icon={exp ? Ban : CalendarX2}
                    tone={exp ? 'danger' : 'warning'}
                  />
                </div>
                <div className="text-xs sm:text-sm text-[#172B36]">
                  Batch <strong>{b.batchNumber}</strong> • Exp {formatDate(b.expiryDate)} • Locations:{' '}
                  {locs.map((l) => `${l.sectionCode} (${l.quantityBaseUnits})`).join(', ')}
                </div>
                <div className="text-xs text-[#64748B]">
                  Supplier: {sup?.name ?? (b.supplierId || 'Unrecorded')} • Value at Risk:{' '}
                  <strong>{formatPaise(risk)}</strong>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {!b.isQuarantined ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        try {
                          await quarantineBatch(
                            b.id,
                            exp ? 'Expired stock quarantined' : 'Near-expiry quarantine',
                          );
                          toast.success(`Batch ${b.batchNumber} quarantined & blocked from POS.`);
                        } catch (error) {
                          showError(error);
                        }
                      }}
                    >
                      <Ban className="w-3.5 h-3.5" /> Quarantine
                    </Button>
                  ) : (
                    <StatusBadge
                      label="Quarantined (Blocked from POS)"
                      icon={ShieldCheck}
                      tone="danger"
                    />
                  )}
                  {b.supplierId && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setReturnReason('Expired / Near-Expiry Return');
                        setReturnTarget({
                          batch: b,
                          medName: med?.brandName ?? b.medicineId,
                          supplierName: sup?.name ?? 'Supplier',
                        });
                      }}
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Return to Supplier
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <ModalDialog
        open={Boolean(returnTarget)}
        onClose={() => setReturnTarget(null)}
        title="Return Batch to Supplier"
        maxWidth="max-w-md"
      >
        {returnTarget && (
          <div className="space-y-3">
            <div className="text-sm font-bold">
              {returnTarget.medName} • Batch {returnTarget.batch.batchNumber}
            </div>
            <div className="text-xs text-[#64748B]">Supplier: {returnTarget.supplierName}</div>
            <Input
              label="Return Reason"
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
            />
            <p className="text-xs text-[#D97706]">
              This removes remaining stock from the store. Contact the distributor separately.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setReturnTarget(null)}>
                Cancel
              </Button>
              <Button
                onClick={async () => {
                  try {
                    await returnExpiredBatchToSupplier(returnTarget.batch.id, returnReason);
                    setReturnTarget(null);
                    toast.success(`Supplier return recorded for ${returnTarget.batch.batchNumber}.`);
                  } catch (error) {
                    showError(error);
                  }
                }}
              >
                Confirm Return
              </Button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
