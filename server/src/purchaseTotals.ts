import type { PurchaseDraftLine, PurchaseReconciliation } from '../../src/types/pharmacy.ts';

export function purchaseLineTotals(line: PurchaseDraftLine) {
  const gross = line.paidPacks * line.purchaseRatePaisePerPack;
  const discount = line.discountPaise ?? 0;
  if (!Number.isSafeInteger(discount) || discount < 0 || discount > gross) {
    throw new Error('The purchase discount must be within the paid line amount.');
  }
  const subtotal = gross - discount;
  const gst = Math.round((subtotal * line.gstPercent) / 100);
  return { subtotal, gst };
}

export function reconcilePurchaseTotals(
  subtotal: number,
  gst: number,
  roundOff: number,
  lineCount: number,
  printed?: PurchaseReconciliation,
) {
  const calculatedTotal = subtotal + gst + roundOff;
  if (!Number.isSafeInteger(roundOff) || !Number.isSafeInteger(calculatedTotal) || calculatedTotal < 0) {
    throw new Error('Check the invoice total and rounding adjustment.');
  }
  if (!printed) return { subtotal, gst, total: calculatedTotal };
  const { printedTotalPaise: total, printedSubtotalPaise: base, printedGstPaise: tax } = printed;
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('Enter the printed invoice total.');
  if (base === undefined && tax === undefined) {
    if (total !== calculatedTotal) throw new Error('The draft total differs from the printed total.');
    return { subtotal, gst, total };
  }
  if (
    base === undefined ||
    tax === undefined ||
    ![base, tax].every((value) => Number.isSafeInteger(value) && value >= 0)
  ) {
    throw new Error('Enter both the printed taxable subtotal and GST total.');
  }
  if (base + tax + roundOff !== total)
    throw new Error('The printed subtotal, GST and round-off must add up to the invoice total.');
  // Line rounding can shift the invoice subtotals by a paise per saved line.
  if (Math.abs(base - subtotal) > lineCount || Math.abs(tax - gst) > lineCount) {
    throw new Error(
      'The printed breakdown differs by more than line rounding. Check rates, quantities, discounts and GST.',
    );
  }
  return { subtotal: base, gst: tax, total };
}
