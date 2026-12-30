import type { AppSettings, SaleInvoice, StoreProfile } from '../../src/types/pharmacy.ts';

export type Receipt = {
  profile: StoreProfile;
  settings: Pick<AppSettings, 'thermalPaperWidth' | 'printGstBreakup'>;
  invoice?: SaleInvoice;
};

const sample = {
  invoiceNumber: 'TEST-001',
  customerName: 'Sample customer',
  cashierName: 'Demo',
  paymentMethod: 'cash',
  gstPaise: 100,
  discountPaise: 0,
  totalPaise: 2100,
  items: [
    {
      medicineName: 'Sample tablets',
      batchNumber: 'B001',
      quantity: 2,
      unitLabel: 'strips',
      unitPricePaise: 1050,
      discountPercent: 0,
      lineTotalPaise: 2100,
    },
  ],
};

export function saleStatus(inv: SaleInvoice) {
  return inv.isReturned ? 'Returned' : inv.paymentMethod === 'credit' ? 'Due at sale' : 'Paid';
}

export function receiptText({ profile, settings, invoice }: Receipt) {
  const inv = invoice ?? sample;
  const width = settings.thermalPaperWidth === '58mm' ? 32 : 48;
  const lines: string[] = [];
  const money = (paise: number) =>
    (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rule = () => lines.push('-'.repeat(width));
  function line(value: string, center = false) {
    let text = value.replace(/\p{Cc}/gu, ' ').trim();
    while (text) {
      const split = text.lastIndexOf(' ', width);
      const n = text.length <= width ? text.length : split > 0 ? split : width;
      lines.push(' '.repeat(center ? Math.floor((width - n) / 2) : 0) + text.slice(0, n));
      text = text.slice(n).trimStart();
    }
  }
  function amount(label: string, paise: number) {
    label = label.replace(/\p{Cc}/gu, ' ');
    const value = money(paise);
    if (label.length + value.length >= width) {
      line(label);
      lines.push(value.padStart(width));
    } else lines.push(label.padEnd(width - value.length) + value);
  }
  if (!invoice) line('TEST PRINT - NOT A SALE', true);
  line(profile.name, true);
  line(profile.address, true);
  if (profile.phone) line('Tel ' + profile.phone, true);
  if (profile.gstin) line('GSTIN ' + profile.gstin, true);
  if (profile.drugLicenceNo) line('DL ' + profile.drugLicenceNo, true);
  rule();
  line(inv.invoiceNumber);
  line(
    invoice
      ? new Date(invoice.createdAt).toLocaleString('en-GB', {
          timeZone: 'Asia/Kolkata',
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : settings.thermalPaperWidth + ' / ' + width + ' columns',
  );
  line('Customer: ' + inv.customerName);
  line('Cashier: ' + inv.cashierName);
  rule();
  const is58 = width === 32;
  const cols = is58
    ? { qty: 12, unit: 0, rate: 9, amt: 11 }
    : { qty: 8, unit: 16, rate: 12, amt: 12 };
  line('Item Name');
  lines.push(
    is58
      ? 'Qty'.padEnd(cols.qty) + 'Rate'.padStart(cols.rate) + 'Amt'.padStart(cols.amt)
      : 'Qty'.padEnd(cols.qty) +
          'Unit'.padEnd(cols.unit) +
          'Rate'.padStart(cols.rate) +
          'Amt'.padStart(cols.amt),
  );
  rule();
  for (const item of inv.items) {
    line(item.medicineName);
    line('Batch ' + item.batchNumber);
    if (item.discountPercent) line('Discount ' + item.discountPercent + '%');
    const rate = money(item.unitPricePaise);
    const amt = money(item.lineTotalPaise);
    if (is58) {
      const qtyUnit = (item.quantity + ' ' + item.unitLabel).replace(/\p{Cc}/gu, ' ').trim();
      if (qtyUnit.length >= cols.qty || rate.length >= cols.rate || amt.length >= cols.amt) {
        line(qtyUnit);
        lines.push((rate.padStart(cols.rate) + amt.padStart(cols.amt)).padStart(width));
      } else {
        lines.push(qtyUnit.padEnd(cols.qty) + rate.padStart(cols.rate) + amt.padStart(cols.amt));
      }
    } else {
      const qty = String(item.quantity);
      const unit = item.unitLabel.replace(/\p{Cc}/gu, ' ').trim();
      if (
        qty.length >= cols.qty ||
        unit.length >= cols.unit ||
        rate.length >= cols.rate ||
        amt.length >= cols.amt
      ) {
        line(qty + ' ' + unit);
        lines.push((rate.padStart(cols.rate) + amt.padStart(cols.amt)).padStart(width));
      } else {
        lines.push(
          qty.padEnd(cols.qty) +
            unit.padEnd(cols.unit) +
            rate.padStart(cols.rate) +
            amt.padStart(cols.amt),
        );
      }
    }
  }
  rule();
  if (settings.printGstBreakup) amount('GST included', inv.gstPaise);
  if (inv.discountPaise) amount('Bill discount', inv.discountPaise);
  amount('TOTAL INR', inv.totalPaise);
  line((invoice ? saleStatus(invoice) : 'Test') + ' / ' + inv.paymentMethod.toUpperCase(), true);
  return lines.join('\n');
}

export function escPos(receipt: Receipt) {
  const text = receiptText(receipt);
  if (/[^\x20-\x7e\n]/u.test(text)) throw Error('Use browser printing for non-ASCII receipt text.');
  return new TextEncoder().encode('\x1b@\x1bM\x00' + text + '\n\n\n\n\n\n\x1dV\x00');
}
