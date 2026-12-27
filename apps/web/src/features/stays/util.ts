import type { ChargeKind, OverrideRow } from '@/lib/api/stays';

export const CHARGE_KINDS: Array<{ value: ChargeKind; label: string }> = [
  { value: 'LAUNDRY', label: 'Laundry' },
  { value: 'EXTRA_CLEAN', label: 'Extra cleaning' },
  { value: 'DAMAGE', label: 'Damage' },
  { value: 'OTHER', label: 'Something else' },
];
export const chargeLabel = (k: ChargeKind) => CHARGE_KINDS.find((c) => c.value === k)!.label;

/** The server insists on words for these two, so the guest can be told what they are paying for. */
export const needsWords = (k: ChargeKind) => k === 'DAMAGE' || k === 'OTHER';

export const OVERRIDE_LABEL: Record<OverrideRow['kind'], string> = {
  DISCOUNT: 'Discount',
  WAIVED: 'Extra taken off',
  PRICE: 'Price set by hand',
  WRITE_OFF: 'Debt written off',
  NIGHT_CHECK: 'Closed by the night check',
  CASH_DIFFERENCE: 'Cash didn’t match',
};

export function dayBefore(iso: string): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}
