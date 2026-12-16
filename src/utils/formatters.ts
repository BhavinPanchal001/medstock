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

const kolkata=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});
export function businessDay(date=new Date()){return kolkata.format(date);}
export function formatDate(value:string|Date):string{
  const d=new Date(value);
  if(Number.isNaN(d.getTime())) return '—';
  const [year,month,day]=businessDay(d).split('-');
  return day+' '+MONTHS[Number(month)-1]+' '+year;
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
  return formatDate(d)+', '+d.toLocaleTimeString('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'});
}

export function daysUntilExpiry(isoDate:string,refDate=new Date()):number{
  return (Date.parse(isoDate.slice(0,10))-Date.parse(businessDay(refDate)))/86400000;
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
  return businessDay(new Date(aIso))===businessDay(bDate);
}
