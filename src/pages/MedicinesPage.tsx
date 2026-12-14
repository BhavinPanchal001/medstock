import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { Edit3, Eye, Filter, MapPin, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '@/components/ui/DataTable';
import { MedicineForm } from '@/components/receiving/SetupForms';
import {
  Button,
  Card,
  ModalDialog,
  RowActionMenu,
  SectionHeader,
  StatusBadge,
} from '@/components/ui/Primitives';
import { getTotalAvailableUnits } from '@/services/pharmacySelectors';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { Medicine } from '@/types/pharmacy';
import { formatDate, formatPaise } from '@/utils/formatters';

interface MedicineRow extends Medicine {
  availableUnits: number;
}

export function MedicinesPage() {
  const navigate = useNavigate();
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const setFinderFocus = usePharmacyStore((s) => s.setFinderFocus);

  const [categoryFilter, setCategoryFilter] = useState('All');
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingMed, setEditingMed] = useState<Medicine | null>(null);
  const [detailMed, setDetailMed] = useState<MedicineRow | null>(null);

  const now = useMemo(() => new Date(), []);
  const categories = useMemo(
    () => ['All', ...new Set(snapshot.medicines.map((m) => m.category))],
    [snapshot.medicines],
  );

  const rows: MedicineRow[] = useMemo(() => {
    return snapshot.medicines
      .filter((m) => categoryFilter === 'All' || m.category === categoryFilter)
      .map((m) => ({
        ...m,
        availableUnits: getTotalAvailableUnits(snapshot, m.id, now),
      }));
  }, [snapshot, categoryFilter, now]);

  const openCreate = () => {
    setEditingMed(null);
    setFormOpen(true);
  };

  const openEdit = (medicine: Medicine) => {
    setEditingMed(medicine);
    setFormOpen(true);
  };

  const columns: ColumnDef<MedicineRow>[] = [
    {
      accessorKey: 'brandName',
      header: 'Medicine',
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => setDetailMed(row.original)}
          className="text-left hover:underline cursor-pointer"
        >
          <div className="font-bold text-[#172B36]">
            {row.original.brandName} ({row.original.strength})
          </div>
          <div className="text-xs text-[#64748B]">{row.original.genericSalt}</div>
        </button>
      ),
    },
    {
      accessorKey: 'category',
      header: 'Category',
      cell: ({ row }) => <span className="text-xs text-[#64748B]">{row.original.category}</span>,
    },
    {
      accessorKey: 'manufacturer',
      header: 'Manufacturer',
      cell: ({ row }) => <span className="text-xs">{row.original.manufacturer}</span>,
    },
    {
      accessorKey: 'hsnCode',
      header: 'HSN / GST',
      cell: ({ row }) => (
        <span className="text-xs">
          {row.original.hsnCode} • {row.original.gstPercent}%
        </span>
      ),
    },
    {
      accessorKey: 'availableUnits',
      header: 'Sellable Stock',
      cell: ({ row }) => {
        const m = row.original;
        const low = m.availableUnits <= m.minStockUnits;
        return (
          <StatusBadge
            label={m.availableUnits === 0 ? 'Out of Stock' : `${m.availableUnits} ${m.baseUnitLabel}s`}
            tone={m.availableUnits === 0 ? 'danger' : low ? 'warning' : 'success'}
            compact
          />
        );
      },
    },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setFinderFocus(row.original.id, row.original.brandName);
              navigate('/finder');
            }}
            title="Find in Rack"
          >
            <MapPin className="w-4 h-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => openEdit(row.original)}
            title="Edit Medicine"
          >
            <Edit3 className="w-4 h-4" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <Link className="text-sm font-semibold text-teal-700 hover:underline" to="/purchases">Back to purchases</Link>
      <SectionHeader
        title={`Medicine Master (${rows.length})`}
        subtitle="Manage brands, salts, HSN codes, GST rates & minimum stock thresholds"
        action={
          <>
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="hidden sm:block h-10 px-3 rounded-lg border border-[#E2E8F0] bg-white text-sm"
            >
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              className="sm:hidden"
              onClick={() => setFilterSheetOpen(true)}
            >
              <Filter className="w-4 h-4" />
              {categoryFilter === 'All' ? 'Filter' : categoryFilter}
            </Button>
            <Button onClick={openCreate}>
              <Plus className="w-4 h-4" /> Add Medicine
            </Button>
          </>
        }
      />

      <DataTable
        data={rows}
        columns={columns}
        searchPlaceholder="Search brand, salt, manufacturer, barcode..."
        pageSize={12}
        mobileCardRender={(m) => {
          const low = m.availableUnits <= m.minStockUnits;
          return (
            <Card className="p-3.5 space-y-2" onClick={() => setDetailMed(m)}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#172B36] truncate">
                    {m.brandName} ({m.strength})
                  </div>
                  <div className="text-xs text-[#64748B] truncate">{m.genericSalt}</div>
                </div>
                <StatusBadge
                  label={m.availableUnits === 0 ? 'Out' : `${m.availableUnits} ${m.baseUnitLabel}s`}
                  tone={m.availableUnits === 0 ? 'danger' : low ? 'warning' : 'success'}
                  compact
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-[#64748B]">
                <span className="truncate">
                  {m.manufacturer} • GST {m.gstPercent}%
                </span>
                <RowActionMenu
                  ariaLabel={`Actions for ${m.brandName}`}
                  actions={[
                    {
                      label: 'View Details',
                      icon: Eye,
                      onClick: () => setDetailMed(m),
                    },
                    {
                      label: 'Find in Rack',
                      icon: MapPin,
                      onClick: () => {
                        setFinderFocus(m.id, m.brandName);
                        navigate('/finder');
                      },
                    },
                    {
                      label: 'Edit Medicine',
                      icon: Edit3,
                      onClick: () => openEdit(m),
                    },
                  ]}
                />
              </div>
            </Card>
          );
        }}
      />

      {/* Mobile Category Filter Sheet */}
      <ModalDialog
        open={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        title="Filter by Category"
        maxWidth="max-w-sm"
      >
        <div className="grid grid-cols-1 gap-2">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => {
                setCategoryFilter(c);
                setFilterSheetOpen(false);
              }}
              className={`min-h-[44px] px-3.5 py-2.5 rounded-xl border text-left text-sm font-semibold cursor-pointer ${
                categoryFilter === c
                  ? 'bg-[#CCFBF1] border-[#0F766E] text-[#0F766E]'
                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#172B36]'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </ModalDialog>

      {/* Add / Edit Medicine Modal */}
      <ModalDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingMed ? `Edit ${editingMed.brandName}` : 'Add New Medicine'}
      >
        <MedicineForm key={editingMed?.id ?? 'new'} existing={editingMed} onCancel={() => setFormOpen(false)} onSave={(medicine) => {
          setFormOpen(false);
          toast.success(`${medicine.brandName} saved.`);
        }} />
      </ModalDialog>

      {/* Medicine Detail Modal */}
      <ModalDialog
        open={Boolean(detailMed)}
        onClose={() => setDetailMed(null)}
        title={detailMed ? detailMed.brandName : 'Medicine Details'}
      >
        {detailMed && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <span className="text-[#64748B]">Salt:</span> {detailMed.genericSalt}
              </div>
              <div>
                <span className="text-[#64748B]">Manufacturer:</span> {detailMed.manufacturer}
              </div>
              <div>
                <span className="text-[#64748B]">Pack:</span> {detailMed.unitsPerPack}{' '}
                {detailMed.baseUnitLabel}s / {detailMed.packUnitLabel}
              </div>
              <div>
                <span className="text-[#64748B]">HSN / GST:</span> {detailMed.hsnCode} •{' '}
                {detailMed.gstPercent}%
              </div>
              <div>
                <span className="text-[#64748B]">Barcode:</span> {detailMed.barcode}
              </div>
              <div>
                <span className="text-[#64748B]">Schedule:</span> {detailMed.scheduleType}
              </div>
            </div>
            <div className="border-t border-[#E2E8F0] pt-3">
              <div className="text-xs font-bold uppercase text-[#64748B] mb-2">
                Batches ({snapshot.batches.filter((b) => b.medicineId === detailMed.id).length})
              </div>
              <div className="space-y-1.5">
                {snapshot.batches
                  .filter((b) => b.medicineId === detailMed.id)
                  .map((b) => (
                    <div
                      key={b.id}
                      className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex justify-between text-xs"
                    >
                      <span>
                        <strong>{b.batchNumber}</strong> • Exp {formatDate(b.expiryDate)}
                      </span>
                      <span>MRP {formatPaise(b.mrpPaisePerPack)}</span>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
