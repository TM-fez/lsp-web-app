import { describe, it, expect } from 'vitest';
import { dayLabel, daysBetween, greeting } from './util';

describe('Desk date words', () => {
  it('prints a calendar day as a day, not a code', () => {
    expect(dayLabel('2026-12-08')).toBe('Tue 8 Dec');
    // node-pg serialises a DATE as a midnight-UTC timestamp; it must not slip a day.
    expect(dayLabel('2026-12-08T00:00:00.000Z')).toBe('Tue 8 Dec');
  });

  it('counts whole days either way', () => {
    expect(daysBetween('2026-11-30', '2026-12-02')).toBe(2);
    expect(daysBetween('2026-12-02', '2026-11-30')).toBe(-2);
  });

  // 05:30 UTC is 07:30 in Gaborone — morning there, whatever the laptop's own zone says.
  it('greets by the clock in Gaborone', () => {
    expect(greeting(new Date('2026-12-02T05:30:00Z'))).toBe('Good morning');
    expect(greeting(new Date('2026-12-02T12:00:00Z'))).toBe('Good afternoon');
    expect(greeting(new Date('2026-12-02T17:00:00Z'))).toBe('Good evening');
  });
});
