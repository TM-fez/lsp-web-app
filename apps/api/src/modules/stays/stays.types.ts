import { z } from 'zod';
import { MAX_MONEY_THEBE } from '../../core/money/limits.js';
import { STAY_TOO_LONG_MESSAGE, withinStayLimit } from '../../core/stayLimits.js';
import { ReservationSourceEnum } from '../reservations/reservations.types.js';
import type { SchedulePart } from '../../core/money/longStay.js';

const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31.')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= '2000-01-01' && s < '2100-01-01';
  }, 'That is not a real date.');
const Money = z
  .number()
  .int()
  .positive('Enter an amount above zero.')
  .max(MAX_MONEY_THEBE, 'That amount is too large — the most one entry can be is P1,000,000.');
const Reason = z.string().trim().min(1, 'Say why, so it makes sense to whoever reads it later.').max(500);

const inOrder = (d: { check_in_date?: string; check_out_date?: string }) =>
  !d.check_in_date || !d.check_out_date || d.check_in_date < d.check_out_date;
const shortEnough = (d: { check_in_date?: string; check_out_date?: string }) =>
  !d.check_in_date || !d.check_out_date || withinStayLimit(new Date(d.check_in_date), new Date(d.check_out_date));

/** "They stayed": the booking's own dates unless staff say the real ones were different. */
export const RecordStaySchema = z
  .object({
    check_in_date: Day.optional(),
    check_out_date: Day.optional(),
    guest_count: z.number().int().positive().max(50).default(1),
    note: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine(inOrder, { message: 'The leaving day must be after the arrival day.', path: ['check_out_date'] })
  .refine(shortEnough, { message: STAY_TOO_LONG_MESSAGE, path: ['check_out_date'] });
export type RecordStayDTO = z.infer<typeof RecordStaySchema>;

/**
 * (Group answers) How many old bookings one press may answer. Under the revenue middleware's own
 * limit of 50 ids a request, so every stay recorded here is on the ledger before the reply.
 */
export const MAX_ANSWERS = 40;
const Ids = z
  .array(z.string().uuid())
  .min(1, 'Tick at least one booking.')
  .max(MAX_ANSWERS, `Answer up to ${MAX_ANSWERS} bookings at a time.`)
  .transform((ids) => [...new Set(ids)]);
export const GroupAnswerEnum = z.enum(['STAYED', 'NO_SHOW']);
export type GroupAnswer = z.infer<typeof GroupAnswerEnum>;

export const AnswerPreviewQuerySchema = z.object({
  answer: GroupAnswerEnum,
  ids: z.string().transform((s) => s.split(',')).pipe(Ids),
});
export const AnswerManySchema = z
  .object({ ids: Ids, answer: GroupAnswerEnum, confirm_unpaid: z.boolean().default(false) })
  .strict();
export type AnswerManyDTO = z.infer<typeof AnswerManySchema>;
export const UndoManySchema = z.object({ ids: Ids }).strict();

/** What a group answer would do, or did, to one booking. `left_out` = why it is not touched. */
export interface GroupAnswerRow {
  id: string;
  left_out: string | null;
  /** Still owed once the stay is recorded, in thebe; 0 for a no-show, which owes nothing. */
  owed_amount: number;
}

/** A stay that happened and was never put in the app at all. */
export const NewPastStaySchema = z
  .object({
    contact_id: z.string().uuid(),
    room_id: z.string().uuid(),
    check_in_date: Day,
    check_out_date: Day,
    guest_count: z.number().int().positive().max(50).default(1),
    source: ReservationSourceEnum.default('WALK_IN'),
    note: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine(inOrder, { message: 'The leaving day must be after the arrival day.', path: ['check_out_date'] })
  .refine(shortEnough, { message: STAY_TOO_LONG_MESSAGE, path: ['check_out_date'] })
  .refine((d) => d.source !== 'BOOKING_COM', {
    message: 'Booking.com stays come in from Booking.com — find the block on the calendar and claim it instead.',
    path: ['source'],
  });
export type NewPastStayDTO = z.infer<typeof NewPastStaySchema>;

export const ChargeKindEnum = z.enum(['LAUNDRY', 'EXTRA_CLEAN', 'DAMAGE', 'OTHER']);
export const AddChargeSchema = z
  .object({ kind: ChargeKindEnum, amount: Money, description: z.string().trim().max(200).optional() })
  .strict()
  .refine((c) => (c.kind !== 'OTHER' && c.kind !== 'DAMAGE') || !!c.description, {
    message: 'Say what it is for, so the guest can be told.',
    path: ['description'],
  });
export type AddChargeDTO = z.infer<typeof AddChargeSchema>;

export const WaiveChargeSchema = z.object({ reason: Reason }).strict();
export type WaiveChargeDTO = z.infer<typeof WaiveChargeSchema>;

/** The price per night a manager agreed, VAT included. Extras stay on top. */
export const SetPriceSchema = z.object({ nightly_amount: Money, reason: Reason }).strict();
export type SetPriceDTO = z.infer<typeof SetPriceSchema>;

export const WriteOffSchema = z.object({ amount: Money, reason: Reason }).strict();
export type WriteOffDTO = z.infer<typeof WriteOffSchema>;

export type { ReservationRequestMeta as StaysRequestMeta } from '../reservations/reservations.types.js';

/** A booking on Today's "Needs an answer" list. */
export interface NeedsAnswerRow {
  id: string;
  contact_id: string;
  guest_name: string;
  room_id: string;
  room_code: string;
  room_name: string;
  check_in_date: string;
  check_out_date: string;
  status: 'PENDING' | 'CONFIRMED' | 'CHECKED_IN';
  source: string;
  occupancy_id: string | null;
  /**
   * MISSED_ARRIVAL — due before today, nights still left: they may yet be checked in.
   * PAST_STAY — the whole stay is behind us and nobody said whether it happened.
   * STILL_IN — checked in, and past their leaving day.
   */
  question: 'MISSED_ARRIVAL' | 'PAST_STAY' | 'STILL_IN';
  days_late: number;
  paid_amount: number;
  /** The agreed total, so a stay paid in full doesn't read "part paid"; null = none agreed yet. */
  folio_total_amount: number | null;
  /** The day the night check will mark it a no-show if nobody answers; null = it never will. */
  closes_on: string | null;
}

export interface StayCharge {
  id: string;
  kind: z.infer<typeof ChargeKindEnum>;
  description: string | null;
  amount: number;
  created_at: Date;
  created_by_name: string | null;
  waived_at: Date | null;
  waived_by_name: string | null;
  waive_reason: string | null;
}

export interface StayAdjustment {
  id: string;
  kind: 'PRICE' | 'WRITE_OFF';
  old_total: number | null;
  new_total: number;
  reason: string;
  created_at: Date;
  created_by_name: string | null;
}

/** Everything on a booking's bill that is not a plain night: extras, changes, monthly parts. */
export interface StayBill {
  charges: StayCharge[];
  adjustments: StayAdjustment[];
  written_off: number;
  /** Empty for stays under 28 nights, or while no price is agreed. */
  schedule: SchedulePart[];
  due_now: number;
  /** Set while a no-show / past stay can still be put back. */
  undo: { until: string; allowed: boolean } | null;
}

/** One line of Money → Overrides: something a person (or the night check) changed by hand. */
export interface OverrideRow {
  id: string;
  kind: 'DISCOUNT' | 'WAIVED' | 'PRICE' | 'WRITE_OFF' | 'NIGHT_CHECK' | 'CASH_DIFFERENCE';
  at: Date;
  by_name: string | null;
  reservation_id: string | null;
  guest_name: string | null;
  room_code: string | null;
  /** What it cost the business, in thebe; null when it isn't an amount. */
  amount: number | null;
  reason: string | null;
}
