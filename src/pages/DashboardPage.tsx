import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CalendarX2,
  ClipboardPlus,
  Package,
  ReceiptText,
  Search,
  ShoppingCart,
  TrendingUp,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, KpiCard, StatusBadge } from '@/components/ui/Primitives';
import {
  getLowStockMedicines,
  getNearOrExpiredBatches,
  getTodaySalesPaise,
} from '@/services/pharmacySelectors';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { useThemeStore } from '@/store/useThemeStore';
import { formatDateTime, formatPaise, isBatchExpired, isSameDay } from '@/utils/formatters';

const actions = [
  { to: '/billing', label: 'New sale', detail: 'Create POS bill', icon: ShoppingCart },
  { to: '/purchases?new=1', label: 'New purchase', detail: 'Receive supplier bill', icon: ClipboardPlus },
  { to: '/inventory', label: 'View stock', detail: 'Quantities & batches', icon: Package },
  { to: '/finder', label: 'Find medicine', detail: 'Search & rack map', icon: Search },
];

export function DashboardPage() {
  const navigate = useNavigate();
  const snapshot = usePharmacyStore((state) => state.snapshot);
  const theme = useThemeStore((state) => state.theme);
  const isDark = theme === 'dark';
  const [now] = useState(() => new Date());

  const todaySalesPaise = useMemo(() => getTodaySalesPaise(snapshot, now), [snapshot, now]);
  const todayBillsCount = useMemo(
    () => snapshot.sales.filter((s) => (!s.isReturned || s.returns?.length) && isSameDay(s.createdAt, now)).length,
    [snapshot.sales, now],
  );
  const lowStock = useMemo(() => getLowStockMedicines(snapshot, now), [snapshot, now]);
  const nearOrExpired = useMemo(() => getNearOrExpiredBatches(snapshot, now), [snapshot, now]);
  const expiredBatches = useMemo(
    () => nearOrExpired.filter((b) => isBatchExpired(b, now)),
    [nearOrExpired, now],
  );
  const expiringSoonBatches = useMemo(
    () => nearOrExpired.filter((b) => !isBatchExpired(b, now)),
    [nearOrExpired, now],
  );

  const recentSales = useMemo(() => snapshot.sales.slice(0, 5), [snapshot.sales]);

  const paymentChartData = useMemo(() => {
    const totals: Record<string, number> = { CASH: 0, UPI: 0, CARD: 0, CREDIT: 0 };
    for (const s of snapshot.sales) {
      if (s.isReturned) continue;
      const key = s.paymentMethod.toUpperCase();
      totals[key] = (totals[key] ?? 0) + s.totalPaise - (s.returns ?? []).reduce((sum,r) => sum + r.amountPaise,0);
    }
    return Object.entries(totals).map(([method, paise]) => ({
      method,
      rupees: Math.round(paise / 100),
    }));
  }, [snapshot.sales]);

  return (
    <div className="mx-auto max-w-6xl space-y-4 sm:space-y-5">
      {/* Quick Actions */}
      <section className="rounded-2xl border border-teal-100 dark:border-teal-900/60 bg-teal-50/80 dark:bg-teal-950/30 p-3.5 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-bold tracking-tight text-slate-900 sm:text-2xl truncate">
              {snapshot.storeProfile.name}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600">
              Quick counter actions and live store health
            </p>
          </div>
        </div>
        <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
          {actions.map(({ to, label, detail, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="rounded-xl border border-teal-100 dark:border-slate-700 bg-white p-3 sm:p-3.5 shadow-xs transition hover:border-teal-400 dark:hover:border-teal-500 focus-visible:outline-2 focus-visible:outline-teal-700 flex flex-col justify-between min-h-[84px]"
            >
              <div className="flex items-center justify-between text-teal-800">
                <Icon className="size-5 shrink-0" />
                <ArrowRight className="size-4 shrink-0" />
              </div>
              <div className="mt-2">
                <h3 className="text-sm font-bold text-slate-900 leading-tight">{label}</h3>
                <p className="mt-0.5 text-xs text-slate-600 line-clamp-1">{detail}</p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* KPI Stats: 1 col on <=375px, 2 cols on 376-1023px, 4 cols on >=1024px */}
      <div className="grid grid-cols-1 min-[376px]:grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          title="Today's Sales"
          value={formatPaise(todaySalesPaise)}
          subtitle={`${todayBillsCount} ${todayBillsCount === 1 ? "invoice" : "invoices"} issued today`}
          icon={TrendingUp}
          tone="primary"
          onClick={() => navigate('/sales')}
        />
        <KpiCard
          title="Low-Stock Medicines"
          value={String(lowStock.length)}
          subtitle="At or below min threshold"
          icon={AlertTriangle}
          tone={lowStock.length > 0 ? 'warning' : 'success'}
          onClick={() => navigate('/inventory?status=low')}
        />
        <KpiCard
          title="Expiring Medicines"
          value={String(expiringSoonBatches.length)}
          subtitle="Batches within 90 days"
          icon={CalendarX2}
          tone={expiringSoonBatches.length > 0 ? 'warning' : 'info'}
          onClick={() => navigate('/expiry')}
        />
        <KpiCard
          title="Expired Medicines"
          value={String(expiredBatches.length)}
          subtitle="Blocked from POS sale"
          icon={Ban}
          tone={expiredBatches.length > 0 ? 'danger' : 'success'}
          onClick={() => navigate('/expiry')}
        />
      </div>

      {/* Expiry Banner if needed */}
      {nearOrExpired.length > 0 && (
        <Link
          to="/expiry"
          className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 dark:border-amber-700/50 bg-amber-50 dark:bg-amber-950/35 p-3.5 text-xs sm:text-sm font-semibold text-amber-900 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 transition-colors"
        >
          <span>
            {nearOrExpired.length} batch{nearOrExpired.length === 1 ? '' : 'es'} need an expiry
            review ({expiredBatches.length} expired, {expiringSoonBatches.length} expiring soon)
          </span>
          <ArrowRight className="size-4 shrink-0" />
        </Link>
      )}

      {/* Chart + Recent Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="p-4 space-y-3 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-[#172B36]">
                Sales by Payment Method
              </h3>
              <p className="text-xs text-[#64748B]">Net sales (₹)</p>
            </div>
          </div>
          <div className="h-[220px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={paymentChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#334155' : '#E2E8F0'} vertical={false} />
                <XAxis dataKey="method" tick={{ fontSize: 12, fill: isDark ? '#94A3B8' : '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: isDark ? '#94A3B8' : '#64748B' }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(value) => [`₹${Number(value ?? 0).toLocaleString('en-IN')}`, 'Sales']}
                  contentStyle={{
                    borderRadius: '0.75rem',
                    borderColor: isDark ? '#334155' : '#E2E8F0',
                    backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                    color: isDark ? '#F1F5F9' : '#172B36',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="rupees" fill={isDark ? '#14B8A6' : '#0F766E'} radius={[6, 6, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-4 space-y-3 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ReceiptText className="w-4 h-4 text-[#0F766E]" />
              <h3 className="text-sm sm:text-base font-bold text-[#172B36]">
                Recent Transactions
              </h3>
            </div>
            <Link to="/sales" className="text-xs font-semibold text-[#0F766E] hover:underline">
              View all
            </Link>
          </div>

          {recentSales.length === 0 ? (
            <p className="text-xs text-[#64748B] py-6 text-center">No sales recorded yet.</p>
          ) : (
            <ul className="divide-y divide-[#E2E8F0]">
              {recentSales.map((inv) => (
                <li key={inv.id}>
                  <Link
                    to={`/sales/${encodeURIComponent(inv.id)}`}
                    className="py-2.5 flex items-center justify-between gap-2 hover:bg-[#F8FAFC] rounded-lg px-1.5 -mx-1.5 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#172B36] truncate">
                        {inv.invoiceNumber} · {inv.customerName}
                      </div>
                      <div className="text-xs text-[#64748B] truncate">
                        {formatDateTime(inv.createdAt)} · {inv.paymentMethod.toUpperCase()}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {!inv.isReturned && !!inv.returns?.length && <StatusBadge label="Partial return" tone="warning" compact />}
              {inv.isReturned && <StatusBadge label="Returned" tone="danger" compact />}
                      <span className="text-sm font-bold text-[#172B36]">
                        {formatPaise(inv.totalPaise, true)}
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
