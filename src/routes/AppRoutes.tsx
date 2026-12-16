import { canVisit } from '@/services/access';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { useLocation } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

const DashboardPage = lazy(() =>
  import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const BillingPage = lazy(() =>
  import('@/pages/BillingPage').then((m) => ({ default: m.BillingPage })),
);
const MedicineFinderPage = lazy(() =>
  import('@/pages/MedicineFinderPage').then((m) => ({ default: m.MedicineFinderPage })),
);
const MedicinesPage = lazy(() =>
  import('@/pages/MedicinesPage').then((m) => ({ default: m.MedicinesPage })),
);
const InventoryPage = lazy(() =>
  import('@/pages/InventoryPage').then((m) => ({ default: m.InventoryPage })),
);
const MedicineStockPage = lazy(() =>
  import('@/pages/MedicineStockPage').then((m) => ({ default: m.MedicineStockPage })),
);
const RackManagementPage = lazy(() =>
  import('@/pages/RackManagementPage').then((m) => ({ default: m.RackManagementPage })),
);
const PurchasesPage = lazy(() =>
  import('@/pages/PurchasesPage').then((m) => ({ default: m.PurchasesPage })),
);
const PurchaseDetailPage = lazy(() =>
  import('@/pages/PurchaseDetailPage').then((m) => ({ default: m.PurchaseDetailPage })),
);
const ExpiryPage = lazy(() =>
  import('@/pages/ExpiryPage').then((m) => ({ default: m.ExpiryPage })),
);
const SalesPage = lazy(() =>
  import('@/pages/SalesPage').then((m) => ({ default: m.SalesPage })),
);
const SaleDetailPage = lazy(() =>
  import('@/pages/SaleDetailPage').then((m) => ({ default: m.SaleDetailPage })),
);
const SalesReturnsPage = lazy(() =>
  import('@/pages/InvoiceReturnsPage').then((m) => ({ default: m.SalesReturnsPage })),
);
const PurchaseReturnsPage = lazy(() =>
  import('@/pages/InvoiceReturnsPage').then((m) => ({ default: m.PurchaseReturnsPage })),
);
const SuppliersPage = lazy(() =>
  import('@/pages/PartnersPages').then((m) => ({ default: m.SuppliersPage })),
);
const CustomersPage = lazy(() =>
  import('@/pages/PartnersPages').then((m) => ({ default: m.CustomersPage })),
);
const AccountsPage = lazy(() =>
  import('@/pages/AccountsPage').then((m) => ({ default: m.AccountsPage })),
);
const ReportsPage = lazy(() =>
  import('@/pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const StaffPage = lazy(() =>
  import('@/pages/StaffPage').then((m) => ({ default: m.StaffPage })),
);
const SettingsPage = lazy(() =>
  import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

function RouteLoading() {
  return (
    <div className="p-8 flex items-center justify-center text-sm font-medium text-[#64748B]">
      Loading module...
    </div>
  );
}

export function AppRoutes() {
  const user=usePharmacyStore(s=>s.snapshot.staff.find(m=>m.id===s.activeStaffId)!);
  const location=useLocation();
  if (!canVisit(user,location.pathname)) return <div role="alert" className="p-8">Permission required</div>;
  return (
    <Suspense fallback={<RouteLoading />}>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/billing" element={<BillingPage />} />
        <Route path="/finder" element={<MedicineFinderPage />} />
        <Route path="/medicines" element={<MedicinesPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/inventory/:medicineId" element={<MedicineStockPage />} />
        <Route path="/racks" element={<RackManagementPage />} />
        <Route path="/purchases" element={<PurchasesPage />} />
        <Route path="/purchases/returns" element={<PurchaseReturnsPage />} />
        <Route path="/purchases/:purchaseId" element={<PurchaseDetailPage />} />
        <Route path="/expiry" element={<ExpiryPage />} />
        <Route path="/sales" element={<SalesPage />} />
        <Route path="/sales/returns" element={<SalesReturnsPage />} />
        <Route path="/sales/:invoiceId" element={<SaleDetailPage />} />
        <Route path="/suppliers" element={<SuppliersPage />} />
        <Route path="/customers" element={<CustomersPage />} />
        <Route path="/accounts" element={<AccountsPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/staff" element={<StaffPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
