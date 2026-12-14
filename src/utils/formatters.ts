import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { ExpiryBucket, MedicineBatch } from '@/types/pharmacy';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function formatIndianInt(value: number): string {
  const str = Math.trunc(value).toString();
  if (str.length <= 3) return str;
  const lastThree = str.slice(-3);
  let rest = str.slice(0, -3);
  const groups: string[] = [];
  while (rest.length > 2) {
    groups.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest.length > 0) groups.unshift(rest);
  return `${groups.join(',')},${lastThree}`;
}

export function formatPaise(paise: number, showDecimals = false): string {
  const negative = paise < 0;
  const absPaise = Math.abs(Math.round(paise));
  const rupees = Math.floor(absPaise / 100);
  const remPaise = absPaise % 100;
  const formattedRupees = formatIndianInt(rupees);
  const prefix = negative ? '-₹' : '₹';
  if (showDecimals || remPaise !== 0) {
    return `${prefix}${formattedRupees}.${remPaise.toString().padStart(2, '0')}`;
  }
  return `${prefix}${formattedRupees}`;
}

function readCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(value);
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function formatDate(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? readCalendarDate(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '—';
  const day = d.getDate().toString().padStart(2, '0');
  const mon = MONTHS[d.getMonth()];
  return `${day} ${mon} ${d.getFullYear()}`;
}

export function formatExpiryDate(expiryDate: string, expiryMonth?: string): string {
  if (expiryMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(expiryMonth)) {
    const [year, month] = expiryMonth.split('-');
    return `${MONTHS[Number(month) - 1]} ${year}`;
  }
  return formatDate(expiryDate);
}

export function formatDateTime(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '—';
  const hh = d.getHours().toString().padStart(2, '0');
  const mm = d.getMinutes().toString().padStart(2, '0');
  return `${formatDate(d)}, ${hh}:${mm}`;
}

export function daysUntilExpiry(isoDate: string, refDate = new Date()): number {
  const exp = readCalendarDate(isoDate);
  const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  const expDay = new Date(exp.getFullYear(), exp.getMonth(), exp.getDate());
  return Math.round((expDay.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function isBatchExpired(batch: MedicineBatch, refDate = new Date()): boolean {
  return daysUntilExpiry(batch.expiryDate, refDate) < 0;
}

export function getExpiryBucket(batch: MedicineBatch, refDate = new Date()): ExpiryBucket {
  const days = daysUntilExpiry(batch.expiryDate, refDate);
  if (days < 0) return 'expired';
  if (days <= 30) return 'within30';
  if (days <= 60) return 'days31to60';
  if (days <= 90) return 'days61to90';
  return 'safe';
}

export function expiryLabel(isoDate: string, refDate = new Date()): string {
  const days = daysUntilExpiry(isoDate, refDate);
  if (days < 0) return `Expired ${-days}d ago`;
  if (days === 0) return 'Expires today';
  return `In ${days}d`;
}

export function isSameDay(aIso: string, bDate: Date): boolean {
  const a = new Date(aIso);
  return (
    a.getFullYear() === bDate.getFullYear() &&
    a.getMonth() === bDate.getMonth() &&
    a.getDate() === bDate.getDate()
  );
}
