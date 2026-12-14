export function medicineStockLink(medicineId: string, filters?: Record<string, string>) {
  const query = new URLSearchParams(filters);
  return `/inventory/${encodeURIComponent(medicineId)}${query.size ? `?${query}` : ''}`;
}
