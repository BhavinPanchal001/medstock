// Shared by the browser preview and the transactional API. Amounts are integer paise.
import type { SaleInvoice, PurchaseInvoice, ReturnLine, ReturnSelection } from '../../src/types/pharmacy.ts';

type Invoice = SaleInvoice | PurchaseInvoice;

// Round cumulative shares rather than individual returns. The last unit takes
// the remainder, including for discounts and invoice-level rounding.
function portion(amount: number, part: number, whole: number) {
  if (!whole) return 0;
  const product = BigInt(Math.abs(amount)) * BigInt(part);
  return Math.sign(amount) * Number((product + BigInt(Math.floor(whole / 2))) / BigInt(whole));
}

export function remainingLines(bill: Invoice): ReturnSelection[] {
  const lines = bill.items.map((item, lineIndex) => ({
    lineIndex,
    quantity: 'quantity' in item ? item.baseUnitsDeducted : item.paidPacks,
    freePacks: 'freePacks' in item ? item.freePacks : 0,
  }));
  for (const entry of bill.returns ?? []) {
    for (const part of entry.lines) {
      lines[part.lineIndex].quantity -= part.quantity;
      lines[part.lineIndex].freePacks -= part.freePacks;
    }
  }
  return lines;
}

export function previewReturn(bill: Invoice, selection?: ReturnSelection[]) {
  if (bill.isReturned) throw Error('Invoice already returned');
  const remaining = remainingLines(bill);
  const requested = selection ?? remaining.filter(r => r.quantity || r.freePacks);
  if (!requested.length) throw Error('Select at least one quantity to return.');
  const seen = new Set<number>();
  const weights = bill.items.map(i => i.lineTotalPaise);
  // Fully free invoices may still have a rounding adjustment.
  if (!weights.some(Boolean)) weights.fill(1);
  const totalWeight = weights.reduce((a,b) => a + b, 0);
  let previous = 0;
  const values = weights.map(weight => {
    const start = previous;
    previous += weight;
    return portion(bill.totalPaise, previous, totalWeight) - portion(bill.totalPaise, start, totalWeight);
  });
  const tax = bill.items.map(item => 'lineGstPaise' in item ? item.lineGstPaise :
    item.lineTotalPaise - (item.paidPacks * item.purchaseRatePaisePerPack - (item.discountPaise ?? 0)));
  let taxDelta = bill.gstPaise - tax.reduce((a,b) => a+b,0);
  for (let i=0; i<tax.length && taxDelta; i++) {
    const extra = Math.max(-tax[i], taxDelta);
    tax[i] += extra;
    taxDelta -= extra;
  }
  const lines: ReturnLine[] = requested.map(({lineIndex, quantity, freePacks}) => {
    const item = bill.items[lineIndex];
    const left = remaining[lineIndex];
    if (!item || seen.has(lineIndex)) throw Error('Invalid or duplicate invoice line.');
    seen.add(lineIndex);
    if (![quantity,freePacks].every(n => Number.isSafeInteger(n) && n >= 0) ||
        quantity + freePacks === 0 || quantity > left.quantity || freePacks > left.freePacks)
      throw Error('Enter whole quantities within the remaining amount for line ' + (lineIndex + 1) + '.');
    const sale = 'baseUnitsDeducted' in item;
    const count = sale ? item.baseUnitsDeducted : item.paidPacks || item.freePacks;
    const before = count - (sale || item.paidPacks ? left.quantity : left.freePacks);
    const after = before + (sale || item.paidPacks ? quantity : freePacks);
    const share = (amount: number) => portion(amount, after, count) - portion(amount, before, count);
    const baseUnits = sale ? quantity : (quantity + freePacks) * item.unitsPerPack;
    const costPaise = sale ? share(item.costPaise) :
      share(item.paidPacks * item.purchaseRatePaisePerPack - (item.discountPaise ?? 0));
    left.quantity -= quantity;
    left.freePacks -= freePacks;
    return { lineIndex, quantity, freePacks, baseUnits, costPaise,
      amountPaise: share(values[lineIndex]), gstPaise: share(tax[lineIndex]),
      taxablePaise: sale ? share(item.lineSubtotalPaise) : costPaise };
  });
  return { lines, complete: remaining.every(r => !r.quantity && !r.freePacks),
    amountPaise: lines.reduce((n,l) => n+l.amountPaise,0),
    gstPaise: lines.reduce((n,l) => n+l.gstPaise,0),
    costPaise: lines.reduce((n,l) => n+l.costPaise,0) };
}
