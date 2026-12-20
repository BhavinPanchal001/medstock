import { showError } from '@/services/api';
import { ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Card, SectionHeader, StatusBadge } from '@/components/ui/Primitives';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { StaffPermissions } from '@/types/pharmacy';
import { cn } from '@/utils/formatters';

const PERM_LABELS: Array<{ key: keyof StaffPermissions; label: string }> = [
  { key: 'billing', label: 'POS Billing' },
  { key: 'discounts', label: 'Apply Discounts' },
  { key: 'purchases', label: 'Purchase Entry' },
  { key: 'inventoryAdjust', label: 'Adjust Stock' },
  { key: 'expiryReturn', label: 'Expiry & Returns' },
  { key: 'reports', label: 'Financial Reports' },
  { key: 'staffSettings', label: 'Staff & Settings' },
];

export function StaffPage() {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const updateStaffMember = usePharmacyStore((s) => s.updateStaffMember);

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Staff & Role Permissions"
        subtitle="Only owners can edit permissions. Changes sign the staff member out."
      />
      <div className="space-y-3">
        {snapshot.staff.map((member) => (
          <Card key={member.id} className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-base font-bold text-[#172B36]">{member.name}</div>
                <div className="text-xs text-[#64748B]">{member.phone}</div>
              </div>
              <StatusBadge label={member.role.toUpperCase()} icon={ShieldCheck} tone="info" compact />
            </div>

            <div className="border-t border-[#E2E8F0] pt-3 flex flex-wrap gap-2">
              {PERM_LABELS.map((p) => {
                const allowed = member.permissions[p.key];
                return (
                  <button
                    key={p.key}
                    disabled={member.role === 'owner'}
                    type="button"
                    onClick={async () => {
                      try {
                        await updateStaffMember({
                          ...member,
                          permissions: {
                            ...member.permissions,
                            [p.key]: !allowed,
                          },
                        });
                        toast.success(`Updated ${p.label} for ${member.name}.`);
                      } catch (error) {
                        showError(error);
                      }
                    }}
                    className={cn(
                      'min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors',
                      allowed
                        ? 'bg-[#CCFBF1] border-[#0F766E] text-[#0F766E]'
                        : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]',
                    )}
                  >
                    {allowed ? '✓ ' : ''}
                    {p.label}
                  </button>
                );
              })}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
