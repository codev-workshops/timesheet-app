import { format, parseISO } from 'date-fns';

// API stores work-entry dates as 'YYYY-MM-DD' text. Parsing such strings with
// `new Date()` treats them as UTC midnight, which renders as the previous day
// in timezones behind UTC. parseISO parses them as local midnight instead.
// Also tolerate legacy epoch-ms values so unmigrated rows never crash the UI.
export function parseEntryDate(value: string | number): Date {
  if (typeof value === 'number' || /^\d+$/.test(value)) {
    const ms = typeof value === 'number' ? value : Number(value);
    const parsed = new Date(ms);
    if (!isNaN(parsed.getTime())) {
      return parseISO(parsed.toISOString().slice(0, 10));
    }
    return parsed;
  }
  return parseISO(value);
}

// Serialize a picker Date to the local calendar day ('YYYY-MM-DD').
// toISOString() would convert to UTC and shift the day near midnight.
export function formatEntryDate(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

// SQLite CURRENT_TIMESTAMP is UTC without a timezone designator ('YYYY-MM-DD HH:MM:SS'),
// which Date parses as local time. Append 'Z' when no timezone offset is present.
export function formatApiTimestamp(timestamp: string): string {
  const normalized = timestamp.includes('T') ? timestamp : timestamp.replace(' ', 'T');
  const withZone = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(normalized) ? normalized : `${normalized}Z`;
  return new Date(withZone).toLocaleDateString();
}
