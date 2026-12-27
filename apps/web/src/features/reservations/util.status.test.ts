import { describe, expect, it } from 'vitest';
import type { ReservationStatus } from '@/types';
import { moneyBadge, stayStatus } from './util';

const label = (status: ReservationStatus, check_in_date: string, check_out_date: string) =>
  stayStatus({ status, check_in_date, check_out_date }, '2027-01-10').label;

describe('stayStatus — one plain word per stay', () => {
  it('reads the day as well as the stored status', () => {
    expect(label('PENDING', '2027-01-12', '2027-01-14')).toBe('waiting to confirm');
    expect(label('CONFIRMED', '2027-01-12', '2027-01-14')).toBe('booked');
    expect(label('CONFIRMED', '2027-01-10', '2027-01-14')).toBe('arriving today');
    expect(label('CONFIRMED', '2027-01-09', '2027-01-14')).toBe('needs an answer');
    expect(label('CHECKED_IN', '2027-01-09', '2027-01-14')).toBe('staying');
    expect(label('CHECKED_IN', '2027-01-09', '2027-01-10')).toBe('leaving today');
    expect(label('CHECKED_IN', '2027-01-07', '2027-01-09')).toBe('should have left');
    expect(label('CHECKED_OUT', '2027-01-07', '2027-01-09')).toBe('left');
    expect(label('NO_SHOW', '2027-01-07', '2027-01-09')).toBe('didn’t arrive');
  });
});

describe('moneyBadge', () => {
  const money = (status: ReservationStatus, folio_total_amount: number | null, paid_amount?: number) =>
    moneyBadge({ status, folio_total_amount, paid_amount })?.label ?? null;
  it('keeps the money apart from the stay', () => {
    expect(money('CONFIRMED', 100, 0)).toBe('unpaid');
    expect(money('CONFIRMED', null, 0)).toBe('unpaid');
    expect(money('CHECKED_IN', 100, 40)).toBe('part paid');
    expect(money('CHECKED_OUT', 100, 100)).toBe('paid');
    expect(money('CHECKED_OUT', 0, 0)).toBe('nothing owed');
    expect(money('CANCELLED', 100, 0)).toBeNull();
    expect(money('CANCELLED', 100, 40)).toBe('holds money');
    expect(money('CONFIRMED', 100)).toBeNull();
  });
});
