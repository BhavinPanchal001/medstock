import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppLayout } from '@/layouts/AppLayout';
import { LoginSetupPage } from '@/pages/LoginSetupPage';
import { AppRoutes } from '@/routes/AppRoutes';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { useThemeStore } from '@/store/useThemeStore';

export default function App() {
  const isLoggedIn = usePharmacyStore((s) => s.isLoggedIn);
  const theme = useThemeStore((s) => s.theme);

  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <Toaster theme={theme} position="top-right" richColors closeButton />
      {!isLoggedIn ? (
        <LoginSetupPage />
      ) : (
        <AppLayout>
          <AppRoutes />
        </AppLayout>
      )}
    </BrowserRouter>
  );
}
