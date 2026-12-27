import { describe, expect, it } from 'vitest';
import { monthlySchedule, scheduleStatus } from '../../../../src/core/money/longStay.js';

describe('monthlySchedule', () => {
  it('leaves a stay under 28 nights as one bill', () => {
    expect(monthlySchedule('2027-01-01', '2027-01-28', 100_000)).toEqual([]);
    expect(monthlySchedule('2027-01-01', '2027-01-29', 100_000)).toHaveLength(1);
  });

  it('is due on arrival and then on the 1st, by nights', () => {
    expect(monthlySchedule('2027-01-20', '2027-03-10', 49_000)).toEqual([
      { due_on: '2027-01-20', nights: 12, amount: 12_000 },
      { due_on: '2027-02-01', nights: 28, amount: 28_000 },
      { due_on: '2027-03-01', nights: 9, amount: 9_000 },
    ]);
  });

  it('never loses or invents a thebe, whatever the total', () => {
    for (const total of [1, 99_999, 1_234_567, 88_888_881]) {
      const parts = monthlySchedule('2027-01-13', '2028-02-29', total);
      expect(parts.reduce((s, p) => s + p.amount, 0)).toBe(total);
      expect(parts.reduce((s, p) => s + p.nights, 0)).toBe(412);
    }
  });
});

describe('scheduleStatus', () => {
  const parts = monthlySchedule('2027-01-20', '2027-03-10', 49_000);
  it('says what should have been paid by today, less what was', () => {
    expect(scheduleStatus(parts, 0, '2027-01-20').due_now).toBe(12_000);
    expect(scheduleStatus(parts, 12_000, '2027-01-31')).toMatchObject({ due_now: 0, first_unpaid: { due_on: '2027-02-01' } });
    expect(scheduleStatus(parts, 12_000, '2027-02-01').due_now).toBe(28_000);
    expect(scheduleStatus(parts, 49_000, '2027-03-05')).toEqual({ due_now: 0, first_unpaid: null });
  });
});
