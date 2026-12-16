import { useReport } from '@/hooks/useReport';
import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Plus, Receipt, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  Card,
  Input,
  KpiCard,
  ModalDialog,
  SelectDropdown,
  SectionHeader,
} from '@/components/ui/Primitives';
import { showError } from '@/services/api';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { PaymentMethod } from '@/types/pharmacy';
import { businessDay, formatDate, formatPaise } from '@/utils/formatters';

export function AccountsPage() {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const addExpense = usePharmacyStore((s) => s.addExpense);

  const [expenseOpen, setExpenseOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [amountRupees, setAmountRupees] = useState('');
  const [category, setCategory] = useState('Utilities');
  const [method, setMethod] = useState<PaymentMethod>('cash');

  const { data, error } = useReport('/accounts');
  if (!data) return <div role="status">{error || 'Loading accounts…'}</div>;
  const summary = {
    cashRegister: data.cashBalancePaise,
    receivables: data.receivablesPaise,
    payables: data.payablesPaise,
    totalExpenses: data.expensePaise,
    byMethod: data.byMethod,
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 min-[376px]:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          title="Cash Register (Net)"
          value={formatPaise(summary.cashRegister)}
          subtitle="Cash sales, purchases, payments and expenses"
          icon={Wallet}
          tone="primary"
        />
        <KpiCard
          title="Customer Receivables"
          value={formatPaise(summary.receivables)}
          subtitle="Credit balances to collect"
          icon={ArrowDownLeft}
          tone="info"
        />
        <KpiCard
          title="Supplier Payables"
          value={formatPaise(summary.payables)}
          subtitle="Outstanding distributor dues"
          icon={ArrowUpRight}
          tone="warning"
        />
        <KpiCard
          title="Store Expenses"
          value={formatPaise(summary.totalExpenses)}
          subtitle={`${snapshot.expenses.length} recorded entries`}
          icon={Receipt}
          tone="danger"
        />
      </div>

      <Card className="p-4 space-y-2.5">
        <h3 className="text-sm font-bold text-[#172B36]">Collections by Payment Method</h3>
        <div className="flex flex-wrap gap-2">
          {(['cash', 'upi', 'card', 'credit'] as PaymentMethod[]).map((m) => (
            <span
              key={m}
              className="px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-bold text-[#172B36]"
            >
              {m.toUpperCase()}: {formatPaise(summary.byMethod[m])}
            </span>
          ))}
        </div>
      </Card>

      <SectionHeader
        title="Expense Ledger"
        action={
          <Button
            onClick={() => {
              setTitle('');
              setAmountRupees('');
              setExpenseOpen(true);
            }}
          >
            <Plus className="w-4 h-4" /> Add Expense
          </Button>
        }
      />

      <div className="space-y-2">
        {snapshot.expenses.map((e) => (
          <Card key={e.id} className="p-3.5 flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-[#172B36]">{e.title}</div>
              <div className="text-xs text-[#64748B]">
                {e.category} • {formatDate(e.date)} • {e.paymentMethod.toUpperCase()}
              </div>
            </div>
            <div className="text-sm font-bold text-[#DC2626]">{formatPaise(e.amountPaise)}</div>
          </Card>
        ))}
      </div>

      <ModalDialog
        open={expenseOpen}
        onClose={() => setExpenseOpen(false)}
        title="Record Store Expense"
        maxWidth="max-w-sm"
      >
        <div className="space-y-3">
          <Input label="Expense Title *" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Input
            label="Amount (₹) *"
            type="number"
            value={amountRupees}
            onChange={(e) => setAmountRupees(e.target.value)}
          />
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-[#64748B]">Category</span>
            <SelectDropdown
              aria-label="Category"
              value={category}
              onChange={setCategory}
              wrapperClassName="w-full"
              options={['Utilities', 'Supplies', 'Maintenance', 'Rent', 'Staff'].map((c) => ({
                value: c,
                label: c,
              }))}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-[#64748B]">Payment Mode</span>
            <SelectDropdown
              aria-label="Payment Mode"
              value={method}
              onChange={(val) => setMethod(val as PaymentMethod)}
              wrapperClassName="w-full"
              options={[
                { value: 'cash', label: 'CASH' },
                { value: 'upi', label: 'UPI' },
                { value: 'card', label: 'CARD' },
              ]}
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setExpenseOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                try {
                  const amt = Math.round((Number.parseFloat(amountRupees) || 0) * 100);
                  if (!title.trim() || amt <= 0) return;
                  await addExpense({
                    id: `exp_${Date.now()}`,
                    storeId: snapshot.storeProfile.storeId,
                    title: title.trim(),
                    category,
                    amountPaise: amt,
                    paymentMethod: method,
                    date: businessDay(),
                    note: '',
                  });
                  setExpenseOpen(false);
                  toast.success('Expense recorded.');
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
