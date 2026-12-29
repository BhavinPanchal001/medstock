import { useState } from 'react';
import { BarChart3, Download } from 'lucide-react';
import { useReport } from '@/hooks/useReport';
import { Button, Card, SectionHeader, SelectDropdown, StatusBadge } from '@/components/ui/Primitives';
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

  const { data, error } = useReport('/reports', dateRange);
  const exportReport = async () => {
    const panel = document.getElementById('report-values');
    if (!panel) return;
    const rows = Array.from(panel.querySelectorAll('div')).map((row) =>
      Array.from(row.children, (c) => c.textContent),
    );
    const xlsx = await import('xlsx');
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(
      book,
      xlsx.utils.aoa_to_sheet([[reportType, dateRange], ...rows]),
      'Report',
    );
    xlsx.writeFile(book, 'MedStock-report.xlsx');
  };

  const metricRow = (label: string, value: string) => (
    <div
      key={label}
      className="py-2 flex items-center justify-between border-b border-[#E2E8F0] last:border-b-0 text-sm"
    >
      <span className="text-[#64748B]">{label}</span>
      <span className="font-bold text-[#172B36]">{value}</span>
    </div>
  );

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Reports & Analytics"
        subtitle="Invoice totals by date and current stock levels"
        action={
          <Button variant="outline" disabled={!data} onClick={exportReport}>
            <Download className="w-4 h-4" /> Export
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

      <SelectDropdown
        aria-label="Date range"
        value={dateRange}
        onChange={setDateRange}
        wrapperClassName="w-full sm:w-60"
        options={['Today', 'Last 7 Days', 'Last 30 Days', 'All dates'].map((d) => ({
          value: d,
          label: d,
        }))}
      />

      <Card className="p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#172B36]">
            {reportType} — {dateRange}
          </h3>
          <StatusBadge label="Store Report" icon={BarChart3} tone="info" compact />
        </div>
        {!data ? (
          <div role="status">{error || 'Loading report…'}</div>
        ) : (
          <div id="report-values">
            {reportType === 'Sales & Profit' && (
              <>
                {metricRow(data.salesReturnsPaise == null ? 'Active invoices' : 'Invoices issued', `${data.salesCount}`)}
                {data.salesReturnsPaise != null && metricRow('Sales returns', formatPaise(data.salesReturnsPaise))}
                {metricRow('Net sales', formatPaise(data.salesPaise))}
                {metricRow('Gross Profit', formatPaise(data.profitPaise))}
                {metricRow('GST Collected', formatPaise(data.salesGstPaise))}
              </>
            )}
            {reportType === 'Purchases' && (
              <>
                {metricRow('Purchase Bills', `${data.purchasesCount}`)}
                {data.purchaseReturnsPaise != null && metricRow('Purchase returns', formatPaise(data.purchaseReturnsPaise))}
                {metricRow('Net purchases', formatPaise(data.purchasesPaise))}
                {data.purchaseVariancePaise != null && metricRow('Return cost variance', formatPaise(data.purchaseVariancePaise))}
              </>
            )}
            {reportType === 'Stock Valuation' && (
              <>
                {metricRow('Total SKUs', `${snapshot.medicines.length}`)}
                {metricRow('Live Valuation (Cost)', formatPaise(data.valuationPaise))}
              </>
            )}
            {reportType === 'Expiry Risk' && (
              <>{metricRow('Batches <= 90d / Expired', `${data.expiry.length}`)}</>
            )}
            {reportType === 'GST / HSN Summary' && (
              <>
                {data.hsn.map((row) =>
                  metricRow(
                    'HSN ' + (row.hsnCode || 'Unspecified') + ' (' + row.gstPercent + '% GST)',
                    formatPaise(row.gstPaise),
                  ),
                )}
                <p className="text-xs text-[#64748B] pt-2">
                  Note: Statutory GSTR-1 / HSN filing format must be validated by a tax professional
                  before production.
                </p>
              </>
            )}
            {reportType === 'Low Stock' &&
              data.lowStock.map(({ medicine: m, available }) =>
                metricRow(m.brandName, available + ' / min ' + m.minStockUnits),
              )}
            {reportType === 'Fast / Slow Moving' &&
              data.movement.map((m) => metricRow(m.brandName, m.unitsSold + (m.unitsSold === 1 ? ' unit sold' : ' units sold')))}
          </div>
        )}
      </Card>
    </div>
  );
}
