import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, useLocation } from "react-router-dom";
import { leaveAdministration } from "@/services/platformApi";
import { toast, Toaster } from "sonner";
import { AppLayout } from "@/layouts/AppLayout";
import { LoginSetupPage } from "@/pages/LoginSetupPage";
import { AppRoutes } from "@/routes/AppRoutes";
import { usePharmacyStore } from "@/store/usePharmacyStore";
import { useThemeStore } from "@/store/useThemeStore";

const SuperAdminPage = lazy(() =>
  import("@/pages/SuperAdminPage").then((m) => ({ default: m.SuperAdminPage })),
);
function Application() {
  const location = useLocation();
  const isLoggedIn = usePharmacyStore((s) => s.isLoggedIn);
  const loading = usePharmacyStore((s) => s.loading);
  const adminRoute = location.pathname === "/super-admin" ||
    location.pathname.startsWith("/super-admin/");
  useEffect(() => {
    if (!adminRoute) void leaveAdministration().catch(() =>
      toast.warning("Signed out locally. Server sign-out could not be confirmed."));
  }, [adminRoute]);
  if (adminRoute)
    return (
      <Suspense fallback={<div className="p-8">Loading administration…</div>}>
        <SuperAdminPage />
      </Suspense>
    );
  return loading ? (
    <div className="p-8 text-center" role="status">
      Loading store…
    </div>
  ) : !isLoggedIn ? (
    <LoginSetupPage />
  ) : (
    <AppLayout>
      <AppRoutes />
    </AppLayout>
  );
}
export default function App() {
  const theme = useThemeStore((s) => s.theme);

  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <Toaster theme={theme} position="top-right" richColors closeButton />
      <Application />
    </BrowserRouter>
  );
}
