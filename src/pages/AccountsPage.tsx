import { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Plus,
  Receipt,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  Card,
  Input,
  KpiCard,
  ModalDialog,
  SectionHeader,
} from '@/components/ui/Primitives';
import { STORE_ID } from '@/mock/seedData';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import type { PaymentMethod } from '@/types/pharmacy';
import { formatDate, formatPaise } from '@/utils/formatters';

export function AccountsPage() {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const addExpense = usePharmacyStore((s) => s.addExpense);

  const [expenseOpen, setExpenseOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [amountRupees, setAmountRupees] = useState('');
  const [category, setCategory] = useState('Utilities');
  const [method, setMethod] = useState<PaymentMethod>('cash');

  const summary = useMemo(() => {
    const totalExpenses = snapshot.expenses.reduce((s, e) => s + e.amountPaise, 0);
    const receivables = snapshot.customers.reduce((s, c) => s + c.creditBalancePaise, 0);
    const payables = snapshot.suppliers.reduce((s, sup) => s + sup.outstandingPaise, 0);

    const byMethod: Record<PaymentMethod, number> = {
      cash: 0,
      upi: 0,
      card: 0,
      credit: 0,
    };
    for (const inv of snapshot.sales) {
      if (!inv.isReturned) {
        byMethod[inv.paymentMethod] += inv.totalPaise;
      }
    }
    const cashExpenses = snapshot.expenses
      .filter((e) => e.paymentMethod === 'cash')
      .reduce((s, e) => s + e.amountPaise, 0);

    return {
      cashRegister: byMethod.cash - cashExpenses,
      receivables,
      payables,
      totalExpenses,
      byMethod,
    };
  }, [snapshot]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 min-[376px]:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          title="Cash Register (Net)"
          value={formatPaise(summary.cashRegister)}
          subtitle="Cash sales minus cash expenses"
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
            <div className="text-sm font-bold text-[#DC2626]">
              {formatPaise(e.amountPaise)}
            </div>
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
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-[#E2E8F0] bg-white text-sm"
            >
              {['Utilities', 'Supplies', 'Maintenance', 'Rent', 'Staff'].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-[#64748B]">Payment Mode</span>
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value as PaymentMethod)}
              className="w-full h-10 px-3 rounded-lg border border-[#E2E8F0] bg-white text-sm"
            >
              <option value="cash">CASH</option>
              <option value="upi">UPI</option>
              <option value="card">CARD</option>
            </select>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setExpenseOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                const amt = Math.round((Number.parseFloat(amountRupees) || 0) * 100);
                if (!title.trim() || amt <= 0) return;
                addExpense({
                  id: `exp_${Date.now()}`,
                  storeId: STORE_ID,
                  title: title.trim(),
                  category,
                  amountPaise: amt,
                  paymentMethod: method,
                  date: new Date().toISOString(),
                  note: '',
                });
                setExpenseOpen(false);
                toast.success('Expense recorded.');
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
