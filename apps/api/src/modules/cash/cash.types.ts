import { z } from 'zod';
import { MAX_MONEY_THEBE } from '../../core/money/limits.js';

const Count = z.number().int().min(0).max(MAX_MONEY_THEBE * 100, 'That amount is too large.');

/** Accounts counted what one person handed in. */
export const ReceiveCashSchema = z
  .object({
    from_user_id: z.string().uuid(),
    /** What the screen said that person was holding — refused if more came in meanwhile. */
    expected_amount: Count,
    counted_amount: Count,
    difference_reason: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((d) => d.counted_amount === d.expected_amount || !!d.difference_reason, {
    message: 'The count is different from what was expected. Say why.',
    path: ['difference_reason'],
  });
export type ReceiveCashDTO = z.infer<typeof ReceiveCashSchema>;

export const BankCashSchema = z
  .object({
    handover_ids: z.array(z.string().uuid()).min(1, 'Choose what you banked.').max(100),
    reference: z.string().trim().min(1, 'Enter the number on the deposit slip.').max(100),
    deposited_on: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31.')
      .refine((s) => {
        const d = new Date(`${s}T00:00:00Z`);
        return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= '2000-01-01';
      }, 'That is not a real date.'),
  })
  .strict();
export type BankCashDTO = z.infer<typeof BankCashSchema>;

export type { ReservationRequestMeta as CashRequestMeta } from '../reservations/reservations.types.js';

export interface CashHolder {
  user_id: string;
  name: string;
  amount: number;
  payments: number;
  since: Date;
}
export interface CashHandover {
  id: string;
  from_name: string;
  received_by_name: string;
  expected_amount: number;
  counted_amount: number;
  difference_reason: string | null;
  received_at: Date;
}
export interface BankDeposit {
  id: string;
  reference: string;
  amount: number;
  deposited_on: string;
  created_by_name: string;
}
/** The three places cash can be: with a person, with Accounts, in the bank. */
export interface CashBoard {
  in_hand: CashHolder[];
  to_bank: CashHandover[];
  banked: BankDeposit[];
}
