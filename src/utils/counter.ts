import type { Medicine, SaleInvoice } from '@/types/pharmacy';
import { formatPaise, formatDateTime } from '@/utils/formatters';
import { usePharmacyStore } from '@/store/usePharmacyStore';
import { toast } from 'sonner';

export function packs(m: Medicine, n: number) {
  const count = (v: number, label: string) => v + ' ' + label + (v === 1 || label.endsWith('s') ? '' : 's');
  const units = count(n, m.baseUnitLabel);
  if (m.unitsPerPack <= 1 || n < m.unitsPerPack) return units;
  const rest = n % m.unitsPerPack;
  return (
    count(Math.floor(n / m.unitsPerPack), m.packUnitLabel) +
    (rest ? ' + ' + count(rest, m.baseUnitLabel) : '') +
    ' (' +
    units +
    ')'
  );
}
export function pref(key: string) {
  try {
    return localStorage.getItem('medstock.ui.' + key) ?? '';
  } catch {
    return '';
  }
}
export function remember(key: string, value: string) {
  try {
    localStorage.setItem('medstock.ui.' + key, value);
  } catch {
    toast.warning('Browser preferences unavailable. This setting could not be saved.');
  }
}
export function loose(m: Medicine) {
  return m.unitsPerPack === 1 || pref('packOnly.' + m.storeId + '.' + m.id) !== 'yes';
}
export function saleStatus(inv: SaleInvoice) {
  return inv.isReturned ? 'Returned' : inv.paymentMethod === 'credit' ? 'Due at sale' : 'Paid';
}
export function printSale(inv: SaleInvoice) {
  const profile = usePharmacyStore.getState().snapshot.storeProfile;
  const paper = document.createElement('article');
  paper.id = 'counter-receipt';
  function line(text: string, bold = false) {
    const el = document.createElement(bold ? 'h3' : 'p');
    el.textContent = text;
    paper.append(el);
  }
  line(profile.name, true);
  line(profile.address);
  line('GSTIN ' + profile.gstin + ' · DL ' + profile.drugLicenceNo);
  line(inv.invoiceNumber + ' · ' + formatDateTime(inv.createdAt));
  line(inv.customerName + ' · ' + inv.cashierName);
  for (const i of inv.items) {
    line(i.medicineName + ' · ' + i.batchNumber, true);
    line(
      i.quantity +
        ' ' +
        i.unitLabel +
        ' × ' +
        formatPaise(i.unitPricePaise, true) +
        (i.discountPercent ? ' less ' + i.discountPercent + '%' : '') +
        ' · ' +
        formatPaise(i.lineTotalPaise, true),
    );
  }
  line('GST included ' + formatPaise(inv.gstPaise, true));
  if (inv.discountPaise) line('Bill discount ' + formatPaise(inv.discountPaise, true));
  line(
    saleStatus(inv) + ' · ' + inv.paymentMethod.toUpperCase() + ' · ' + formatPaise(inv.totalPaise, true),
    true,
  );
  document.body.append(paper);
  try {
    window.print();
  } finally {
    paper.remove();
  }
}
