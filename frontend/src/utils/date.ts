import { format, isValid, parseISO } from 'date-fns';

export function toLocalDateString(d: Date): string | null {
  return isValid(d) ? format(d, 'yyyy-MM-dd') : null;
}

export function formatEntryDate(date: string | number): string {
  if (typeof date === 'string') return format(parseISO(date), 'P');
  const utc = new Date(date);
  const local = new Date(0, 0, 1);
  local.setFullYear(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
  return format(local, 'P');
}
