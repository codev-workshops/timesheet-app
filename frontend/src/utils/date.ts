import { format, isValid } from 'date-fns';

export function toLocalDateString(d: Date): string | null {
  return isValid(d) ? format(d, 'yyyy-MM-dd') : null;
}
