import { useMemo, useState } from 'react';
import { CreditCard, Search, UserPlus, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  Card,
  Input,
  ModalDialog,
  SectionHeader,
  StatusBadge,
} from '@/components/ui/Primitives';
import { showError } from '@/services/api';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { Supplier } from '@/types/pharmacy';
import { formatPaise } from '@/utils/formatters';

export function SuppliersPage() {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const recordSupplierPayment = usePharmacyStore((s) => s.recordSupplierPayment);

  const [payTarget, setPayTarget] = useState<Supplier | null>(null);
  const [amountRupees, setAmountRupees] = useState('');
  const [query, setQuery] = useState('');

  const filteredSuppliers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return snapshot.suppliers;
    return snapshot.suppliers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.contactPerson.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q),
    );
  }, [snapshot.suppliers, query]);

  return (
    <div className="space-y-4">
      <SectionHeader
        title={`Suppliers (${filteredSuppliers.length})`}
        subtitle="Distributor GSTIN, purchase invoices & outstanding payable balances"
      />
      <Card className="p-3">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search supplier name, contact or phone..."
            className="w-full h-11 sm:h-10 pl-9 pr-3 rounded-lg border border-[#E2E8F0] bg-white text-base sm:text-sm"
          />
        </div>
      </Card>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {filteredSuppliers.map((s) => {
          const count = snapshot.purchases.filter((p) => p.supplierId === s.id).length;
          return (
            <Card key={s.id} className="p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="text-base font-bold text-[#172B36]">{s.name}</div>
                <StatusBadge
                  label={`Due: ${formatPaise(s.outstandingPaise)}`}
                  icon={Wallet}
                  tone={s.outstandingPaise > 0 ? 'warning' : 'success'}
                />
              </div>
              <div className="text-xs sm:text-sm text-[#172B36]">
                Contact: {s.contactPerson} ({s.phone}) • GSTIN: {s.gstin}
              </div>
              <div className="text-xs text-[#64748B]">
                {s.address} • {count} purchase invoice(s)
              </div>
              {s.outstandingPaise > 0 && (
                <div className="pt-1">
                  <Button
                    size="sm"
                    onClick={() => {
                      setPayTarget(s);
                      setAmountRupees((s.outstandingPaise / 100).toFixed(2));
                    }}
                  >
                    Record Payment
                  </Button>
                </div>
              )}
            </Card>
          );
        })}
      </div>

      <ModalDialog
        open={Boolean(payTarget)}
        onClose={() => setPayTarget(null)}
        title={payTarget ? `Pay ${payTarget.name}` : 'Supplier Payment'}
        maxWidth="max-w-sm"
      >
        {payTarget && (
          <div className="space-y-4">
            <Input
              label="Amount (₹)"
              type="number"
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPayTarget(null)}>
                Cancel
              </Button>
              <Button
                onClick={async () => {
                  try {
                    const paise = Math.round((Number.parseFloat(amountRupees) || 0) * 100);
                    if (paise <= 0) return;
                    await recordSupplierPayment(payTarget.id, paise);
                    setPayTarget(null);
                    toast.success('Supplier payment recorded.');
                  } catch (error) {
                    showError(error);
                  }
                }}
              >
                Confirm Payment
              </Button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}

export function CustomersPage() {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const upsertCustomer = usePharmacyStore((s) => s.upsertCustomer);
  const recordCustomerPayment = usePharmacyStore((s) => s.recordCustomerPayment);

  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [query, setQuery] = useState('');

  const filteredCustomers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return snapshot.customers;
    return snapshot.customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q),
    );
  }, [snapshot.customers, query]);

  return (
    <div className="space-y-4">
      <SectionHeader
        title={`Customers (${filteredCustomers.length})`}
        subtitle="Customer purchase totals & credit ledger"
        action={
          <Button
            onClick={() => {
              setName('');
              setPhone('');
              setAddress('');
              setAddOpen(true);
            }}
          >
            <UserPlus className="w-4 h-4" /> Add Customer
          </Button>
        }
      />

      <Card className="p-3">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search customer name, phone or area..."
            className="w-full h-11 sm:h-10 pl-9 pr-3 rounded-lg border border-[#E2E8F0] bg-white text-base sm:text-sm"
          />
        </div>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {filteredCustomers.map((c) => (
          <Card key={c.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-[#172B36]">{c.name}</span>
                {c.creditBalancePaise !== 0 && (
                  <StatusBadge
                    label={
                      c.creditBalancePaise < 0
                        ? `Store credit: ${formatPaise(-c.creditBalancePaise)}`
                        : `Credit: ${formatPaise(c.creditBalancePaise)}`
                    }
                    icon={CreditCard}
                    tone={c.creditBalancePaise < 0 ? 'info' : 'warning'}
                    compact
                  />
                )}
              </div>
              <div className="text-xs text-[#64748B]">
                {c.phone} • {c.address}
              </div>
              <div className="text-xs font-semibold text-[#172B36]">
                Total Purchases: {formatPaise(c.totalPurchasesPaise)}
              </div>
            </div>
            {c.creditBalancePaise > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  try {
                    await recordCustomerPayment(c.id, c.creditBalancePaise);
                    toast.success(`Cleared credit balance for ${c.name}.`);
                  } catch (error) {
                    showError(error);
                  }
                }}
              >
                Settle Credit
              </Button>
            )}
          </Card>
        ))}
      </div>

      <ModalDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Customer"
        maxWidth="max-w-sm"
      >
        <div className="space-y-3">
          <Input label="Customer Name *" value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <Input label="Address" value={address} onChange={(e) => setAddress(e.target.value)} />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                try {
                  if (!name.trim()) return;
                  await upsertCustomer({
                    id: `cust_${Date.now()}`,
                    storeId: snapshot.storeProfile.storeId,
                    name: name.trim(),
                    phone: phone.trim() || '—',
                    address: address.trim(),
                    creditBalancePaise: 0,
                    totalPurchasesPaise: 0,
                    isWalkIn: false,
                  });
                  setAddOpen(false);
                  toast.success('Customer added.');
                } catch (error) {
                  showError(error);
                }
              }}
            >
              Save
            </Button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
