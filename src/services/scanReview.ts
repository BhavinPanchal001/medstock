import type { ScannedPurchaseBill, ScannedPurchaseLine } from './purchaseBillText.ts';

const paise = (value: string) => Math.round(Number(value) * 100);

export function lineWarnings(line: ScannedPurchaseLine) {
  const missing = [
    !line.description && 'medicine',
    !line.packing && 'pack',
    !line.batch && 'batch',
    !line.expiry && 'expiry',
    !line.paid && 'quantity',
    !line.free && 'free quantity',
    !line.rate && 'purchase rate',
    !line.mrp && 'MRP',
    !line.gst && 'GST',
    !line.discount && !line.discountPercent && 'discount',
  ].filter(Boolean);
  const warnings = missing.length ? ['Missing ' + missing.join(', ') + '.'] : [];
  if (line.rate && line.mrp && Number(line.rate) > Number(line.mrp)) {
    warnings.push('Rate exceeds MRP. Check the billed unit.');
  }
  if (line.paid && line.rate) {
    const gross = Number(line.paid) * paise(line.rate);
    if (line.printedGross && gross !== paise(line.printedGross)) {
      warnings.push('Quantity × rate differs from the printed amount of ₹' + line.printedGross + '.');
    }
    if (line.printedTaxable && (line.discount || line.discountPercent)) {
      const discount = line.discount
        ? paise(line.discount)
        : Math.round((gross * Number(line.discountPercent)) / 100);
      if (Math.abs(gross - discount - paise(line.printedTaxable)) > 1) {
        warnings.push('Check the discount and printed taxable amount of ₹' + line.printedTaxable + '.');
      }
    }
  }
  return warnings;
}

export function quantityWarning(bill: ScannedPurchaseBill, reviewed = 0) {
  if (!bill.printedQuantity || !bill.lines.every((row) => row.paid)) return '';
  const paid = bill.lines.reduce((n, row) => n + Number(row.paid), reviewed);
  return paid === Number(bill.printedQuantity)
    ? ''
    : 'Paid quantity totals ' +
        paid +
        ' but the invoice shows ' +
        bill.printedQuantity +
        '. Check missing or duplicate rows.';
}
