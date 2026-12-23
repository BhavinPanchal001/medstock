// Keep OCR fields independent. Reject ambiguous grouping instead of moving a decimal point.
export function scanAmount(value: string) {
  let raw = value.trim().replace(/^(?:₹|INR|Rs\.?)\s*/i, '');
  if (
    /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(raw) ||
    /^\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d{1,2})?$/.test(raw)
  ) {
    raw = raw.replaceAll(',', '');
  } else if (/^\d+,\d{1,2}$/.test(raw)) {
    raw = raw.replace(',', '.');
  }
  return /^\d{1,9}(?:\.\d{1,2})?$/.test(raw) ? raw : '';
}

export function scanExpiry(value: string) {
  const raw = value.trim().replace(/\s*([./-])\s*/g, '$1');
  const iso = raw.match(/^(20\d\d)[./-](\d{1,2})$/);
  const printed = raw.match(/^(\d{1,2})[./-](20\d\d|\d{2})$/);
  const month = iso?.[2] ?? printed?.[1];
  const year = iso?.[1] ?? printed?.[2];
  if (!month || !year || Number(month) < 1 || Number(month) > 12) return '';
  return year.padStart(4, '20') + '-' + month.padStart(2, '0');
}
