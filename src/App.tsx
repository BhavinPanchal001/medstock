import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppLayout } from '@/layouts/AppLayout';
import { LoginSetupPage } from '@/pages/LoginSetupPage';
import { AppRoutes } from '@/routes/AppRoutes';
import { usePharmacyStore } from '@/store/usePharmacyStore';

export default function App() {
  const isLoggedIn = usePharmacyStore((s) => s.isLoggedIn);

  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <Toaster position="top-right" richColors closeButton />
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
