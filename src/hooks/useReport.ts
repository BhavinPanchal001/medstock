import { useEffect, useMemo, useState } from 'react';
import { api } from '@/services/api';
import { businessDay } from '@/utils/formatters';
import type { Medicine, PaymentMethod } from '@/types/pharmacy';
import { usePharmacyStore } from '@/store/usePharmacyStore';
interface Report {
  salesCount: number;
  salesReturnsPaise: number;
  purchaseReturnsPaise: number;
  purchaseVariancePaise: number;
  purchasesCount: number;
  salesPaise: number;
  purchasesPaise: number;
  profitPaise: number;
  salesGstPaise: number;
  valuationPaise: number;
  cashBalancePaise: number;
  receivablesPaise: number;
  payablesPaise: number;
  expensePaise: number;
  byMethod: Record<PaymentMethod, number>;
  hsn: { hsnCode: string; gstPercent: number; gstPaise: number }[];
  movement: { medicineId: string; brandName: string; unitsSold: number }[];
  lowStock: { medicine: Medicine; available: number }[];
  expiry: unknown[];
}
export function useReport(endpoint: string, range = 'All dates') {
  const snapshot = usePharmacyStore((s) => s.snapshot);
  const request = useMemo(() => ({ endpoint, range, snapshot }), [endpoint, range, snapshot]);
  const [state, setState] = useState<{ request?: typeof request; data?: Report; error?: string }>({});
  useEffect(() => {
    let current = true;
    const days = range === 'Today' ? 1 : parseInt(range.split(' ')[1]);
    const to = businessDay();
    const from = days ? new Date(Date.parse(to) - (days - 1) * 86400000).toISOString().slice(0, 10) : '';

    api<Report>(endpoint + (from ? '?from=' + from + '&to=' + to : ''))
      .then((data) => {
        if (current) setState({ request, data });
      })
      .catch((error) => {
        if (current) setState({ request, error: error.message });
      });
    return () => {
      current = false;
    };
  }, [endpoint, range, request]);
  return state.request === request ? state : {};
}
