import { scanAmount, scanExpiry } from '../../server/src/scanFields.ts';

export interface ScannedPurchaseLine {
  description: string;
  batch: string;
  expiry: string;
  manufactureDate?: string;
  packing: string;
  hsn: string;
  paid: string;
  free: string;
  mrp: string;
  rate: string;
  gst: string;
  discount: string;
  discountPercent?: string;
  printedGross?: string;
  printedTaxable?: string;
}

export interface ScannedPurchaseBill {
  supplier: string;
  invoice: string;
  date: string;
  total: string;
  printedSubtotal?: string;
  printedQuantity?: string;
  printedGst?: string;
  roundOff?: string;
  excludedLines?: { line: ScannedPurchaseLine; reason: string }[];
  lines: ScannedPurchaseLine[];
}

export function printedPackCount(packing: string, baseUnitLabel: string) {
  const value = packing.toUpperCase().replace(/\s/g, '');
  const type = baseUnitLabel.trim().toLowerCase();
  const tablets = /^tablets?$/.test(type);
  const capsules = /^capsules?$/.test(type);
  if (!tablets && !capsules) return undefined;
  const single = value.match(tablets ? /^(\d+)(?:T|TAB|TABS|TABLETS?)$/ : /^(\d+)(?:C|CAP|CAPS|CAPSULES?)$/);
  const multiple = value.match(/^(\d+)[X*×](\d+)(?:T|TAB|CAP)?$/);
  const count = single ? Number(single[1]) : multiple ? Number(multiple[1]) * Number(multiple[2]) : NaN;
  return Number.isSafeInteger(count) && count > 0 ? count : undefined;
}

const money = /^\d+\.\d{2}$/;
const quantity = /^\d+(?:\.0+)?$/;
const expiry = /\b(0[1-9]|1[0-2])\s*[-/]\s*(\d{4}|\d{2})\b/;
const hsn = /\b300\d{5}\b/;

export function emptyScannedLine(): ScannedPurchaseLine {
  return { description: '', batch: '', expiry: '', packing: '', hsn: '', paid: '', free: '', mrp: '', rate: '', gst: '', discount: '' };
}

function expiryMonth(match: RegExpMatchArray) {
  const [, month, year] = match;
  return `${year.length === 2 ? '20' + year : year}-${month}`;
}

function invoiceDate(text: string) {
  const match = text.match(/\b(\d{2})[-/](\d{2})[-/](\d{4}|\d{2})\b/);
  if (!match) return '';
  const [, day, month, rawYear] = match;
  const year = rawYear.length === 2 ? '20' + rawYear : rawYear;
  const date = `${year}-${month}-${day}`;
  const dateTime = new Date(date);
  return Number.isFinite(dateTime.getTime()) && dateTime.toISOString().slice(0, 10) === date ? date : '';
}

const tokenise = (text: string) => text.replace(/[|{}]/g, ' ').trim().split(/\s+/).filter(Boolean);
const cleanMoney = (value: string | undefined) => value?.replace(/^[^\d]+|[^\d]+$/g, '') ?? '';

export function readDeepPrices(text: string) {
  const amounts = tokenise(text).map((token) => token.match(/^[^\w]*(\d{1,6}[.,:]\d{2})[^\w]*$/)?.[1]?.replace(/[,:]/, '.') ?? '');
  for (let i = 0; i < amounts.length; i++) {
    if (!amounts[i]) continue;
    const [rate, surcharge, discount, net, gst, tax, total] = amounts.slice(i).filter(Boolean);
    const qty = (Number(net) + Number(discount) - Number(surcharge)) / Number(rate);
    const paid = Math.round(qty);
    if (!total || !Number.isFinite(qty) || Number(rate) <= 0 || paid < 1 || paid > 999 ||
        Math.abs(qty - paid) > .015 || Number(gst) > 100 ||
        Math.abs(Number(net) * Number(gst) / 100 - Number(tax)) > .03 ||
        Math.abs(Number(net) + Number(tax) - Number(total)) > .03) continue;
    const mrp = amounts[i - 1];
    return { ...(mrp && Number(mrp) >= Number(rate) ? { mrp } : {}), rate, paid: String(paid), discount, gst, free: '0' };
  }
}

function readDeepLine(raw: string): ScannedPurchaseLine | null {
  const month = raw.match(expiry);
  const itemCode = raw.match(hsn);
  if (!month || (itemCode && month.index! > itemCode.index!)) return null;
  const afterMonth = raw.slice(month.index! + month[0].length);
  const batch = tokenise(afterMonth).find((token) => /^[A-Z\d-]{5,}$/i.test(token));
  if (!itemCode && !/\bBONUS\b/i.test(afterMonth)) return null;
  const body = (itemCode ? raw.slice(itemCode.index! + itemCode[0].length) : afterMonth.replace(/^\s*[\w-]+(?:\s+S?OM\d+)?\s*/, ''))
    .replace(/^[\s#§¥]+/, '');
  const company = body.match(/\s+(?:CIP|AVE|UNI)[\s_.—-]+/i);
  const amountIndex = body.search(/\s+\d+\.\d{2}\b/);
  const description = body.slice(0, company?.index ?? (amountIndex === -1 ? body.length : amountIndex)).trim();
  if (!description) return null;
  const values = company ? tokenise(body.slice(company.index! + company[0].length)) : [];
  const packingIndex = values.findIndex((value) => /^\d+(?:TAB|CAP|ML|GM|T|C)$/i.test(value));
  const amounts = packingIndex >= 0 ? values.slice(packingIndex + 1).map(cleanMoney) : [];
  const hasPrices = money.test(amounts[0] ?? '') && money.test(amounts[1] ?? '') &&
    Number(amounts[0]) > 0 && Number(amounts[1]) > 0 && Number(amounts[1]) <= Number(amounts[0]);
  const bonus = /\bBONUS\b/i.test(body);
  const count = (packingIndex > 0 ? values[packingIndex - 1] : values[0] ?? '').replace(/^[—«<✓]+/, '');
  return {
    ...emptyScannedLine(), description, batch: batch ?? '', expiry: expiryMonth(month), hsn: itemCode?.[0] ?? '',
    packing: packingIndex >= 0 ? values[packingIndex] : '',
    paid: bonus ? '0' : quantity.test(count) ? String(Number(count)) : '',
    free: bonus && quantity.test(count) ? String(Number(count)) : '',
    mrp: hasPrices || (bonus && money.test(amounts[0] ?? '')) ? amounts[0] : '',
    rate: bonus ? '0' : hasPrices ? amounts[1] : '',
    discount: hasPrices && money.test(amounts[3] ?? '') ? amounts[3] : '',
    gst: hasPrices && money.test(amounts[5] ?? '') && Number(amounts[5]) <= 100 ? amounts[5] : '',
    ...(bonus ? {} : readDeepPrices(body)),
  };
}

function readParitaLine(raw: string): ScannedPurchaseLine | null {
  // The printed row number can touch the HSN, and the grid can clip one HSN digit.
  const itemCode = raw.match(/^[\s|/"']*(?:[1-9]\d?\s*)?(300\d{4,5})\s*/);
  if (!itemCode) return null;
  const body = raw.slice(itemCode[0].length);
  const price = body.match(/\b\d+[.,]\d{2}\b/);
  const description = body.slice(0, price?.index).split(/[|{}]/)[0]
    .replace(/\s+\d{2,4}\s+\d{2}\s*\/\s*\d+T\b.*$/i, '')
    .replace(/_/g, ' ').trim().slice(0, 100);
  if (!description) return null;
  // Anchor each side separately. A damaged Exp. cell must not erase the neighbouring columns.
  const rowText = (price ? body.slice(price.index! + price[0].length) : body)
    .replace(/\b(\d{1,2})\s*\/\s*(\d{2,4})\b/g, '$1/$2');
  const fields = tokenise(rowText)
    .map((value) => /^\d+,\d{2}$/.test(value) ? value.replace(',', '.') : value);
  const packingIndex = fields.findIndex((field) => /^\d+([X*]\d+|T|ML)$/i.test(field));
  const left = packingIndex < 0 ? [] : fields.slice(packingIndex);
  // Decimal quantities and MRPs (such as 10.00) are not month/year tokens.
  const month = fields.findIndex((field) => /[-/]/.test(field) && !!scanExpiry(field));
  const tail = fields.slice(-6);
  const completeTail = tail.length === 6 && money.test(tail[3]) && quantity.test(tail[4]) && money.test(tail[5]);
  const right = month >= 0 ? fields.slice(month + 1) : completeTail ? tail : [];
  const batch = month > 0 ? fields[month - 1] : left[4] ?? '';
  const rate = money.test(right[0] ?? '') ? right[0] : '';
  const paid = quantity.test(left[1] ?? '') ? String(Number(left[1])) : '';
  const taxable = money.test(right[3] ?? '') ? right[3] : '';
  const discount = rate && paid && taxable ? Math.round(Number(rate) * 100) * Number(paid) - Math.round(Number(taxable) * 100) : -1;
  return {
    ...emptyScannedLine(), description,
    expiry: month >= 0 ? scanExpiry(fields[month]) : '',
    hsn: itemCode[1].length === 8 ? itemCode[1] : '',
    batch: /^[A-Z\d-]{5,}$/i.test(batch) && !scanExpiry(batch) ? batch : '',
    packing: left[0] ?? '',
    paid,
    free: quantity.test(left[2] ?? '') ? String(Number(left[2])) : '',
    mrp: scanAmount(month > 1 && money.test(fields[month - 2]) ? fields[month - 2] : left[3] ?? ''),
    rate,
    gst: quantity.test(right[4] ?? '') ? right[4] : '',
    discount: discount >= 0 ? (discount / 100).toFixed(2) : '',
    printedGross: money.test(right[5] ?? '') ? right[5] : '',
    printedTaxable: taxable,
  };
}

export function parsePurchaseBillText(text: string): ScannedPurchaseBill {
  const deepSupplier = /deep\s+distributors/i.test(text);
  const paritaSupplier = /parita\s+distributors/i.test(text);
  const rows = text.split('\n');
  const deep = deepSupplier || /EX[. ]DT.*DESCRIPTION/i.test(text) ||
    rows.filter((line) => /\b\d{2}[-/]\d{2}\s+[A-Z0-9]+\s+300\d{5}\b/i.test(line)).length >= 2;
  const parita = paritaSupplier || /new\s*mrp|\bFQ\s+MRP\s+Batch/i.test(text) || /\bDB-T\//i.test(text);
  const numberedHeader = rows.find((line) => /\bbill\s*#\s*[A-Z\d][\w/-]+/i.test(line));
  const deepHeader = deep ? rows.find((line) => /\b(?:TAX[ -]*INVOICE|NO[.: ]+\d{3,})\b/i.test(line)) : undefined;
  const header = numberedHeader ?? deepHeader;
  const headerIndex = header ? rows.indexOf(header) : -1;
  const nearby = headerIndex >= 0 ? rows.slice(headerIndex, headerIndex + 6) : [];
  const dateHeader = nearby.find((line) => /\bdate\s*[:=]/i.test(line) && invoiceDate(line));
  const separateDate = nearby.find((line) => /^\s*\d{2}[-/]\d{2}[-/](?:\d{4}|\d{2})\s*$/.test(line));
  const reference = numberedHeader?.match(/\bBill\s*#\s*([\w/-]+)/i)?.[1] ??
    deepHeader?.match(/\bN[O0D][.\s]*[:=]?\s*(\d{3,})\b/i)?.[1] ?? '';
  const date = header ? invoiceDate(header) || invoiceDate(dateHeader ?? separateDate ?? '') : '';
  return {
    supplier: deepSupplier ? 'Deep Distributors' : paritaSupplier ? 'Parita Distributors' : '',
    invoice: reference,
    date,
    total: text.match(/\b(?:NET\s+TOTAL|GRAND\s+TOTAL)\s*[:! ]*([\d,]+[.-]\d{2})\b/i)?.[1]?.replace(/,/g, '').replace('-', '.') ?? '',
    lines: !deep && !parita ? [] : rows.map(deep ? readDeepLine : readParitaLine).filter((row) => row !== null),
  };
}

export function scorePurchaseBill(text: string) {
  const bill = parsePurchaseBillText(text);
  const hsnMentions = text.match(/300\d{4,5}/g)?.length ?? 0;
  return hsnMentions + Number(Boolean(bill.supplier)) * 4 + Number(Boolean(bill.invoice)) * 4 +
    Number(Boolean(bill.date)) * 3 + Number(Boolean(bill.total)) * 3 +
    bill.lines.reduce((score, line) => score + 5 + [line.batch, line.expiry, line.rate, line.mrp, line.paid].filter(Boolean).length, 0);
}
