import { printSale, saleStatus } from '@/utils/counter';
import { useMemo, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Printer, ReceiptText, RotateCcw, Search } from 'lucide-react';
import { Card, EmptyState, SelectDropdown } from '@/components/ui/Primitives';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { businessDay, formatDateTime, formatPaise } from '@/utils/formatters';

export function SalesPage() {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const [query, setQuery] = useState('');
  const [params] = useSearchParams();
  const requestedInvoice = params.get('invoice');

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [method, setMethod] = useState('');
  const phones = useMemo(() => new Map(snapshot.customers.map((c) => [c.id, c.phone])), [snapshot.customers]);
  const filtered = snapshot.sales.filter((inv) => {
    const date=businessDay(new Date(inv.createdAt));
    return (
      (!from || date >= from) &&
      (!to || date <= to) &&
      (!method || (method === 'returned' ? inv.isReturned || !!inv.returns?.length : inv.paymentMethod === method)) &&
      [inv.invoiceNumber, inv.customerName, phones.get(inv.customerId)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    );
  });
  if (requestedInvoice && snapshot.sales.some((s) => s.id === requestedInvoice)) {
    return <Navigate replace to={`/sales/${encodeURIComponent(requestedInvoice)}`} />;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link className="text-sm font-semibold text-teal-700 hover:underline" to="/billing">
          Back to new sale
        </Link>
        <Link
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-teal-700 px-3 text-sm font-semibold text-white hover:bg-teal-800"
          to="/sales/returns"
        >
          <RotateCcw className="size-4" aria-hidden="true" /> Sales Returns
        </Link>
      </div>
      <Card className="p-3 flex flex-wrap gap-2 items-end">
        <div className="relative min-w-0 grow">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search sales"
            placeholder="Invoice, customer or mobile"
            className="w-full h-11 sm:h-10 pl-9 pr-3 rounded-lg border border-[#E2E8F0] bg-white text-base sm:text-sm"
          />
        </div>
        <label className="text-xs text-slate-600">
          From
          <input
            className="counter-input block"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className="text-xs text-slate-600">
          To
          <input
            className="counter-input block"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <SelectDropdown
          aria-label="Payment filter"
          value={method}
          onChange={setMethod}
          wrapperClassName="min-w-[150px]"
          options={[
            { value: '', label: 'All payments' },
            ...['cash', 'upi', 'card', 'credit', 'returned'].map((m) => ({
              value: m,
              label: m.toUpperCase(),
            })),
          ]}
        />
        <button
          className="p-2 text-sm font-semibold text-teal-700"
          onClick={() => {
            setMethod('');
            setFrom('');
            setTo('');
            setQuery('');
          }}
        >
          Clear
        </button>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          icon={ReceiptText}
          title="No matching sales"
          description="Try another invoice number or customer name."
        />
      ) : (
        <Card className="overflow-x-auto">
          <div className="hidden grid-cols-[1fr_1.1fr_1.2fr_1fr_1fr_5rem] bg-slate-50 p-3 text-xs font-semibold text-slate-600 lg:grid">
            <span>Invoice</span>
            <span>Date</span>
            <span>Customer</span>
            <span>Payment</span>
            <span>Amount</span>
            <span>Receipt</span>
          </div>
          {filtered.map((inv) => (
            <div
              key={inv.id}
              className="flex items-center border-t border-slate-100 p-3 text-sm hover:bg-teal-50/50 dark:hover:bg-teal-950/40"
            >
              <Link
                to={'/sales/' + encodeURIComponent(inv.id)}
                className="grid flex-1 grid-cols-2 items-center gap-y-1 lg:grid-cols-[1fr_1.1fr_1.2fr_1fr_1fr]"
              >
                <strong className="break-all text-teal-700">{inv.invoiceNumber}</strong>
                <span className="text-xs text-slate-500">{formatDateTime(inv.createdAt)}</span>
                <span>
                  {inv.customerName}
                  <small className="block text-slate-500">{phones.get(inv.customerId)}</small>
                </span>
                <span className="text-xs">
                  {inv.paymentMethod.toUpperCase()}
                  <strong
                    className={
                      inv.isReturned || inv.paymentMethod === 'credit'
                        ? 'block text-amber-700'
                        : 'block text-teal-700'
                    }
                  >
                    {!inv.isReturned && inv.returns?.length ? 'Partial return' : saleStatus(inv)}
                  </strong>
                </span>
                <strong>{formatPaise(inv.totalPaise, true)}</strong>
              </Link>
              <button
                className="inline-flex w-20 items-center justify-center gap-1 py-2 text-sm text-teal-700"
                onClick={() => printSale(inv)}
              >
                <Printer className="size-4" />
                Print
              </button>
            </div>
          ))}
          <div className="p-3 text-right text-sm font-semibold">
            {filtered.length} {filtered.length === 1 ? 'bill' : 'bills'} · Total excluding returns{' '}
            {formatPaise(
              filtered.reduce((sum, i) => sum + (i.isReturned ? 0 : i.totalPaise - (i.returns ?? []).reduce((n,r) => n + r.amountPaise, 0)), 0),
              true,
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
