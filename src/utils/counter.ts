import type { Medicine, SaleInvoice } from '@/types/pharmacy';
import { printReceipt } from '@/services/printer';
import { usePharmacyStore } from '@/store/usePharmacyStore';

export function packs(m: Medicine, n: number) {
  const count = (v: number, label: string) =>
    v + ' ' + label + (v === 1 || label.endsWith('s') ? '' : 's');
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
export function loose(m: Medicine) {
  return m.unitsPerPack === 1 || !m.packOnly;
}
export { saleStatus } from '@/utils/receipt';
export function printSale(inv: SaleInvoice) {
  const { storeProfile, settings } = usePharmacyStore.getState().snapshot;
  printReceipt({ profile: storeProfile, settings, invoice: inv });
}
