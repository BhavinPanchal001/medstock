import { useEffect, useState } from 'react';
import { api } from '@/services/api';
import { businessDay } from '@/utils/formatters';
import type { Medicine, PaymentMethod } from '@/types/pharmacy';
import { usePharmacyStore } from '@/store/usePharmacyStore';
interface Report {
  salesCount:number; purchasesCount:number; salesPaise:number; purchasesPaise:number;
  profitPaise:number; salesGstPaise:number; valuationPaise:number;
  cashBalancePaise:number; receivablesPaise:number; payablesPaise:number;
  expensePaise:number; byMethod:Record<PaymentMethod,number>;
  hsn:{hsnCode:string;gstPercent:number;gstPaise:number}[];
  movement:{medicineId:string;brandName:string;unitsSold:number}[];
  lowStock:{medicine:Medicine;available:number}[]; expiry:unknown[];
}
export function useReport(endpoint:string,range='All dates'){
  const snapshot=usePharmacyStore(s=>s.snapshot);
  const [state,setState]=useState<{data?:Report;error?:string}>({});
  useEffect(()=>{
    let current=true;
    const days=range==='Today'?1:parseInt(range.split(' ')[1]);
    const to=businessDay();
    const from=days?new Date(Date.parse(to)-(days-1)*86400000).toISOString().slice(0,10):'';
    setState({});
    api<Report>(endpoint+(from?'?from='+from+'&to='+to:'')).then(data=>{
      if(current) setState({data});
    }).catch(error=>{if(current) setState({error:error.message});});
    return ()=>{current=false;};
  },[endpoint,range,snapshot]);
  return state;
}
