import { describe, expect, it } from 'vitest';
import { toLocalDateString } from './date';

describe('QE10: local calendar dates', () => {
  it('preserves the locally selected day at 00:30 and 23:30', () => {
    expect(toLocalDateString(new Date(2026, 11, 1, 0, 30))).toBe('2026-12-01');
    expect(toLocalDateString(new Date(2026, 11, 1, 23, 30))).toBe('2026-12-01');
  });

  it('preserves leap days and rejects invalid dates', () => {
    expect(toLocalDateString(new Date(2024, 1, 29))).toBe('2024-02-29');
    expect(toLocalDateString(new Date('invalid'))).toBeNull();
  });
});

describe('COD-16 QE09: entry dates', () => {
  it('formats YYYY-MM-DD and epoch-millisecond leap days as the same calendar date', async () => {
    const { formatEntryDate } = await import('./date');
    expect(formatEntryDate('2024-02-29')).toBe('02/29/2024');
    expect(formatEntryDate(Date.UTC(2024, 1, 29))).toBe('02/29/2024');
  });
});
