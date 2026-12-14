import { useMemo, useState } from 'react';
import { BarChart3, Download } from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  Card,
  SectionHeader,
  StatusBadge,
} from '@/components/ui/Primitives';
import {
  getLiveStockValuationPaise,
  getLowStockMedicines,
  getNearOrExpiredBatches,
  getTotalAvailableUnits,
} from '@/services/pharmacySelectors';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { cn, formatPaise } from '@/utils/formatters';

const REPORT_TYPES = [
  'Sales & Profit',
  'Purchases',
  'Stock Valuation',
  'Expiry Risk',
  'GST / HSN Summary',
  'Low Stock',
  'Fast / Slow Moving',
] as const;

export function ReportsPage() {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const [reportType, setReportType] = useState<(typeof REPORT_TYPES)[number]>('Sales & Profit');
  const [dateRange, setDateRange] = useState('Last 30 Days');

  const now = useMemo(() => new Date(), []);
  const activeSales = useMemo(
    () => snapshot.sales.filter((s) => !s.isReturned),
    [snapshot.sales],
  );
  const activePurchases = useMemo(
    () => snapshot.purchases.filter((p) => !p.isReturned),
    [snapshot.purchases],
  );

  const totalSales = activeSales.reduce((s, i) => s + i.totalPaise, 0);
  const totalProfit = activeSales.reduce(
    (s, i) => s + (i.totalPaise - i.gstPaise - i.totalCostPaise),
    0,
  );
  const totalGst = activeSales.reduce((s, i) => s + i.gstPaise, 0);
  const totalPurchases = activePurchases.reduce((s, p) => s + p.totalPaise, 0);
  const lowStock = getLowStockMedicines(snapshot, now);
  const expiryRisk = getNearOrExpiredBatches(snapshot, now);

  const metricRow = (label: string, value: string) => (
    <div key={label} className="py-2 flex items-center justify-between border-b border-[#E2E8F0] last:border-b-0 text-sm">
      <span className="text-[#64748B]">{label}</span>
      <span className="font-bold text-[#172B36]">{value}</span>
    </div>
  );

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Reports & Analytics"
        subtitle="Interactive demo summaries • Export generates preview notification"
        action={
          <Button
            variant="outline"
            onClick={() =>
              toast.info(
                `Demo export "${reportType} (${dateRange})" — Excel/PDF export deferred to production.`,
              )
            }
          >
            <Download className="w-4 h-4" /> Mock Export
          </Button>
        }
      />

      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 sm:flex-wrap sm:overflow-visible">
        {REPORT_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setReportType(t)}
            className={cn(
              'min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap',
              reportType === t
                ? 'bg-[#CCFBF1] border-[#0F766E] text-[#0F766E]'
                : 'bg-white border-[#E2E8F0] text-[#64748B]',
            )}
          >
            {t}
          </button>
        ))}
      </div>

      <select
        aria-label="Date range"
        value={dateRange}
        onChange={(e) => setDateRange(e.target.value)}
        className="h-11 sm:h-10 px-3 rounded-lg border border-[#E2E8F0] bg-white text-base sm:text-sm w-full sm:w-60"
      >
        {['Today', 'Last 7 Days', 'Last 30 Days', 'All Demo Data'].map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
      </select>

      <Card className="p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#172B36]">
            {reportType} — {dateRange}
          </h3>
          <StatusBadge label="Demo Report" icon={BarChart3} tone="info" compact />
        </div>
        <div>
          {reportType === 'Sales & Profit' && (
            <>
              {metricRow('Total Active Invoices', `${activeSales.length}`)}
              {metricRow('Gross Sales', formatPaise(totalSales))}
              {metricRow('Gross Profit', formatPaise(totalProfit))}
              {metricRow('GST Collected', formatPaise(totalGst))}
            </>
          )}
          {reportType === 'Purchases' && (
            <>
              {metricRow('Purchase Bills', `${activePurchases.length}`)}
              {metricRow('Total Purchase Value', formatPaise(totalPurchases))}
            </>
          )}
          {reportType === 'Stock Valuation' && (
            <>
              {metricRow('Total SKUs', `${snapshot.medicines.length}`)}
              {metricRow('Live Valuation (Cost)', formatPaise(getLiveStockValuationPaise(snapshot)))}
            </>
          )}
          {reportType === 'Expiry Risk' && (
            <>{metricRow('Batches <= 90d / Expired', `${expiryRisk.length}`)}</>
          )}
          {reportType === 'GST / HSN Summary' && (
            <>
              {metricRow('HSN 30049099 (12% GST)', formatPaise(totalGst))}
              <p className="text-xs text-[#64748B] pt-2">
                Note: Statutory GSTR-1 / HSN filing format must be validated by a tax professional
                before production.
              </p>
            </>
          )}
          {reportType === 'Low Stock' &&
            lowStock.map((m) =>
              metricRow(
                m.brandName,
                `${getTotalAvailableUnits(snapshot, m.id, now)} / min ${m.minStockUnits}`,
              ),
            )}
          {reportType === 'Fast / Slow Moving' &&
            snapshot.medicines
              .slice(0, 10)
              .map((m) =>
                metricRow(
                  m.brandName,
                  `${getTotalAvailableUnits(snapshot, m.id, now)} ${m.baseUnitLabel}s in stock`,
                ),
              )}
        </div>
      </Card>
    </div>
  );
}
