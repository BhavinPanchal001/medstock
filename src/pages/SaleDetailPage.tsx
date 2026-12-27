import { printSale, saleStatus } from '@/utils/counter';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Printer, ReceiptText, RotateCcw } from 'lucide-react';
import { Button, Card, EmptyState, ModalDialog, StatusBadge } from '@/components/ui/Primitives';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { formatDateTime, formatPaise } from '@/utils/formatters';
import { medicineStockLink } from '@/utils/stockLinks';

export function SaleDetailPage() {
  const { invoiceId } = useParams();
  const snapshot = usePharmacyStore((s) => s.snapshot);

  const [receiptOpen, setReceiptOpen] = useState(false);

  const invoice = snapshot.sales.find((s) => s.id === invoiceId);

  if (!invoice) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Link
          className="inline-flex items-center gap-1 text-sm font-semibold text-teal-700 hover:underline"
          to="/sales"
        >
          <ArrowLeft className="size-4" /> Back to sales history
        </Link>
        <EmptyState
          icon={ReceiptText}
          title="Sale invoice not found"
          description="Choose an invoice from sales history."
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Link
        className="inline-flex items-center gap-1 text-sm font-semibold text-teal-700 hover:underline"
        to="/sales"
      >
        <ArrowLeft className="size-4" /> Back to sales history
      </Link>

      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-[#172B36]">{invoice.invoiceNumber}</h2>
              {!invoice.isReturned && !!invoice.returns?.length && <StatusBadge label="Partial return" tone="warning" compact />}
              {invoice.isReturned && <StatusBadge label="Returned" tone="danger" compact />}
            </div>
            <p className="text-sm text-[#64748B]">
              Customer: <strong className="text-[#172B36]">{invoice.customerName}</strong> ·{' '}
              {formatDateTime(invoice.createdAt)}
            </p>
            <p className="text-xs text-[#64748B]">
              Payment: {invoice.paymentMethod.toUpperCase()} · {saleStatus(invoice)} · Cashier:{' '}
              {invoice.cashierName}
            </p>
            {invoice.isReturned && invoice.returnReason && (
              <p className="text-xs text-[#DC2626]">Return reason: {invoice.returnReason}</p>
            )}
          </div>
          <div className="text-left sm:text-right">
            <div className="text-xs text-[#64748B]">Net Total</div>
            <div className="text-2xl font-bold text-[#0F766E]">{formatPaise(invoice.totalPaise, true)}</div>
          </div>
        </div>

        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-[#E2E8F0] pt-3 text-sm">
          <div>
            <dt className="text-xs text-[#64748B]">Subtotal</dt>
            <dd className="font-semibold text-[#172B36]">{formatPaise(invoice.subtotalPaise, true)}</dd>
          </div>
          <div>
            <dt className="text-xs text-[#64748B]">GST</dt>
            <dd className="font-semibold text-[#172B36]">{formatPaise(invoice.gstPaise, true)}</dd>
          </div>
          <div>
            <dt className="text-xs text-[#64748B]">Bill Discount</dt>
            <dd className="font-semibold text-[#172B36]">{formatPaise(invoice.discountPaise, true)}</dd>
          </div>
          <div>
            <dt className="text-xs text-[#64748B]">Items</dt>
            <dd className="font-semibold text-[#172B36]">{invoice.items.length}</dd>
          </div>
        </dl>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3">
          <Link
            className="text-sm font-semibold text-teal-700 hover:underline"
            to={`/inventory?view=movements&invoice=${encodeURIComponent(invoice.id)}`}
          >
            View stock movements
          </Link>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setReceiptOpen(true)}>
              <ReceiptText className="w-3.5 h-3.5" /> Receipt Preview
            </Button>
            <Link
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold hover:bg-slate-50"
              to={`/sales/returns?invoice=${encodeURIComponent(invoice.id)}`}
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />{' '}
              {invoice.isReturned ? 'View sales return' : 'Start sales return'}
            </Link>
          </div>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC]">
          <h3 className="text-sm font-bold text-[#172B36]">Sold Items ({invoice.items.length})</h3>
        </div>
        <ul className="divide-y divide-[#E2E8F0]">
          {invoice.items.map((item, idx) => (
            <li key={idx} className="p-4 flex flex-wrap items-start justify-between gap-3 text-sm">
              <div className="space-y-1">
                <div className="font-bold text-[#172B36]">{item.medicineName}</div>
                <div className="text-xs text-[#64748B]">
                  Batch {item.batchNumber} · Shelf {item.sectionCode} · {item.quantity} {item.unitLabel} (
                  {item.baseUnitsDeducted} base units)
                </div>
                <div className="text-xs text-[#64748B]">
                  Rate {formatPaise(item.unitPricePaise, true)} / {item.unitLabel} · GST {item.gstPercent}%
                  {item.discountPercent > 0 && ` · Discount ${item.discountPercent}%`}
                </div>
                <Link
                  className="inline-block text-xs font-semibold text-teal-700 hover:underline"
                  to={medicineStockLink(item.medicineId, { view: 'movements', invoice: invoice.id })}
                >
                  View medicine movements
                </Link>
              </div>
              <div className="text-right">
                <div className="font-bold text-[#172B36]">{formatPaise(item.lineTotalPaise, true)}</div>
                <div className="text-xs text-[#64748B]">GST {formatPaise(item.lineGstPaise, true)}</div>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <ModalDialog
        open={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        title={`Receipt ${invoice.invoiceNumber}`}
        maxWidth="max-w-md"
      >
        <div className="space-y-3 text-sm">
          <div className="font-bold">{snapshot.storeProfile.name}</div>
          <div className="text-xs text-[#64748B]">GSTIN: {snapshot.storeProfile.gstin}</div>
          <div className="border-t border-[#E2E8F0] pt-2 space-y-1 text-xs">
            {invoice.items.map((item, idx) => (
              <div key={idx} className="flex justify-between">
                <span>
                  {item.medicineName} × {item.quantity} {item.unitLabel}
                  {item.discountPercent > 0 && (
                    <span className="block text-slate-500">Item discount {item.discountPercent}%</span>
                  )}
                </span>
                <span className="font-semibold">{formatPaise(item.lineTotalPaise, true)}</span>
              </div>
            ))}
          </div>
          <div className="border-t border-[#E2E8F0] pt-2 flex justify-between font-bold">
            <span>
              {saleStatus(invoice)} ({invoice.paymentMethod.toUpperCase()})
            </span>
            <span>{formatPaise(invoice.totalPaise, true)}</span>
          </div>
          <div className="flex justify-end gap-2 pt-2 no-print">
            <Button variant="outline" onClick={() => setReceiptOpen(false)}>
              Close
            </Button>
            <Button onClick={() => printSale(invoice)}>
              <Printer className="w-4 h-4" /> Print
            </Button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
