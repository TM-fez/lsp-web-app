import { z } from 'zod';
import { MAX_MONEY_THEBE } from '../../core/money/limits.js';
import { STAY_TOO_LONG_MESSAGE, withinStayLimit } from '../../core/stayLimits.js';
import type { ReservationRow } from '../../db/types.js';
import type { CRMRequestMeta, PaginatedResult, PaginationOptions } from '../crm/crm.types.js';

export const ReservationStatusEnum = z.enum([
  'PENDING',
  'CONFIRMED',
  'CHECKED_IN',
  'CHECKED_OUT',
  'CANCELLED',
  // OTA-imported calendar block (Booking.com). Set ONLY by channel sync, never by a
  // user — intentionally absent from UserInputReservationStatusEnum below, and rejected
  // by UpdateReservationSchema.
  'BLOCKED',
  // Confirmed, due, and nobody arrived (migration 065). Set only through
  // POST /reservations/:id/no-show, never by a direct status edit.
  'NO_SHOW',
]);

// A reservation can only be CREATED as PENDING. CONFIRMED is never set directly by a
// client: it is reached through one of the three sanctioned writers named in invariant 3
// — settlePaid() (payment arrived), confirmWithoutPayment() (staff vouched for it), or
// claimOtaBooking() (a Booking.com block gained a real guest). Each audits who did it.
export const UserInputReservationStatusEnum = z.enum([
  'PENDING',
]);

// Where a booking originated — unified channel + CRM origin. Mirrors the
// reservations.source CHECK (DIRECT/WEBSITE from channel sync, BOOKING_COM for OTA
// imports, plus the manual CRM channels).
export const ReservationSourceEnum = z.enum([
  'DIRECT',
  'WEBSITE',
  'WALK_IN',
  'PHONE',
  'EMAIL',
  'BOOKING_COM',
  'CORPORATE',
  'OTHER',
]);

export const CreateReservationSchema = z.object({
  contact_id: z.string().uuid(),
  room_id: z.string().uuid(),
  check_in_date: z.coerce.date(),
  check_out_date: z.coerce.date(),
  notes: z.string().nullable().optional(),
  source: ReservationSourceEnum.default('WALK_IN'),
  status: UserInputReservationStatusEnum.default('PENDING'),
  // CRM (A4): who arranged the booking + who the invoice goes to (both optional).
  booking_coordinator_id: z.string().uuid().nullable().optional(),
  billing_contact_id: z.string().uuid().nullable().optional(),
}).refine(data => data.check_in_date < data.check_out_date, {
  message: "Check-out date must be after check-in date",
  path: ["check_out_date"],
})
  // (Audit H-1) The engine refuses more anyway; saying so here keeps the answer a plain 400.
  .refine((data) => withinStayLimit(data.check_in_date, data.check_out_date), {
    message: STAY_TOO_LONG_MESSAGE,
    path: ["check_out_date"],
  });

export const UpdateReservationSchema = z.object({
  contact_id: z.string().uuid().optional(),
  room_id: z.string().uuid().optional(),
  check_in_date: z.coerce.date().optional(),
  check_out_date: z.coerce.date().optional(),
  notes: z.string().nullable().optional(),
  source: ReservationSourceEnum.optional(),
  status: ReservationStatusEnum.optional(), // Allow status updates explicitly
  booking_coordinator_id: z.string().uuid().nullable().optional(),
  billing_contact_id: z.string().uuid().nullable().optional(),
}).refine((data) => data.status !== 'BLOCKED', {
  message: 'BLOCKED is managed by channel sync and cannot be set manually',
  path: ['status'],
});

// Tier 1 of the OTA contact-info plan: staff copy the guest's details from the
// Booking.com extranet/Pulse app into a real contact, then claim the block with it.
export const ClaimOtaBookingSchema = z.object({
  contact_id: z.string().uuid(),
});

export const DiscountTypeEnum = z.enum(['PERCENT', 'FIXED']);

export const SetDiscountSchema = z
  .object({
    discount_type: DiscountTypeEnum,
    discount_value: z.number().int().positive().max(MAX_MONEY_THEBE, 'That amount is too large — the most one entry can be is P1,000,000.'), // percent points, or thebe for FIXED
    discount_reason: z.string().max(500).optional().nullable(),
  })
  .refine((d) => d.discount_type !== 'PERCENT' || d.discount_value <= 100, {
    message: 'A percentage discount cannot exceed 100',
    path: ['discount_value'],
  });

// Record a payment already taken off-system (cash at the desk, EFT, mobile money)
// against a PENDING booking, so it can reach CONFIRMED. A booking made on the public
// site arrives with no quote/hold/intent behind it, and only settlePaid() may confirm
// a reservation — so without this there is no path from "guest paid at reception" to
// a confirmed booking. Amount defaults to the booking's own priced total (discount
// applied), which is why it is optional here.
export const MarkPaidSchema = z.object({
  method: z.enum(['CARD', 'MOBILE_MONEY', 'EFT', 'CASH', 'CORPORATE_CREDIT']),
  /** Thebe. Omit to charge the booking's full priced total. */
  amount: z.number().int().positive().max(MAX_MONEY_THEBE, 'That amount is too large — the most one entry can be is P1,000,000.').optional(),
  /** Bank/receipt reference the guest gave, kept on the payment attempt. */
  reference: z.string().max(200).optional().nullable(),
  note: z.string().max(500).optional().nullable(),
  /** (091) Email the guest their receipt once the payment is recorded. */
  email_receipt: z.boolean().optional(),
});

export type CreateReservationDTO = z.infer<typeof CreateReservationSchema>;
export type UpdateReservationDTO = z.infer<typeof UpdateReservationSchema>;
export type SetDiscountDTO = z.infer<typeof SetDiscountSchema>;
export type ClaimOtaBookingDTO = z.infer<typeof ClaimOtaBookingSchema>;
export type MarkPaidDTO = z.infer<typeof MarkPaidSchema>;

// List rows are enriched with guest + room display fields via LEFT JOINs, so the
// UI never shows bare UUIDs and can search by guest name / room code.
export interface ReservationListRow extends ReservationRow {
  guest_name: string | null;
  room_code: string | null;
  room_name: string | null;
  property_id: string | null;
  property_name: string | null;
  // CRM display names for the two optional booking contacts (A4).
  booking_coordinator_name: string | null;
  billing_contact_name: string | null;
  /** The live check-in, so the booking itself can offer Check out. By-id reads only. */
  occupancy_id?: string | null;
}

/**
 * Confirming a stay WITHOUT money in hand (owner decision 2026-09-07, invariant 3).
 * The note is optional but encouraged — it is the "why" a manager reads later when the
 * guest has left without paying, and it lands in the audit diff alongside who did it.
 */
export const ConfirmReservationSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type ConfirmReservationDTO = z.infer<typeof ConfirmReservationSchema>;

/**
 * One invoice as it appears on a booking's folio — enough to explain the arithmetic
 * on screen ("what made up the P500 we've received?") without a second request.
 */
export interface FolioInvoiceLine {
  id: string;
  number: string;
  kind: 'DEPOSIT' | 'BALANCE' | 'REFUND';
  status: 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'REFUNDED' | 'VOID';
  total_amount: number;
  /** Credit notes already raised against this receipt (R8). */
  refunded_amount: number;
  created_at: Date;
}

/**
 * The MONEY axis of a booking (migration 067) — total / paid / outstanding, all in
 * integer thebe. Orthogonal to `status`: nothing here decides whether the booking
 * holds the room (invariant 7).
 *
 * `total_source` is deliberately on the wire. 'FOLIO' means the agreed price was
 * frozen on the booking and is authoritative. 'PRICED' means it was never frozen and
 * this figure was recomputed from TODAY's rate plan — a best guess that will move if
 * rates move. The UI must be able to tell the guest which one they are looking at.
 */
export interface ReservationFolio {
  reservation_id: string;
  currency: string;
  total_amount: number;
  paid_amount: number;
  outstanding_amount: number;
  /** Paid beyond the agreed total — a refund due (e.g. a stay shortened after payment). */
  credit_amount: number;
  /** REFUNDED (R9): agreed total brought to P0 by a full refund — nothing paid, nothing owed. */
  payment_state: 'UNPAID' | 'PART_PAID' | 'PAID' | 'REFUNDED';
  total_source: 'FOLIO' | 'PRICED';
  invoices: FolioInvoiceLine[];
}

/** The three folio figures alone, for list rows that want a badge, not a breakdown. */
export interface FolioTotals {
  reservation_id: string;
  paid_amount: number;
  outstanding_amount: number;
  payment_state: 'UNPAID' | 'PART_PAID' | 'PAID';
}

/**
 * (091) Where a stay is by the calendar, whatever anyone recorded: `past` = the guest left, or the
 * leaving day has come and nobody said whether they did; `current` = everything else. Lists use it
 * so a finished booking moves to Past stays by itself instead of waiting in Confirmed for ever.
 */
export const StayStageEnum = z.enum(['past', 'current']);

export interface ReservationFilters {
  search?: string;
  stage?: z.infer<typeof StayStageEnum>;
  status?: z.infer<typeof ReservationStatusEnum>;
  source?: z.infer<typeof ReservationSourceEnum>;
  room_id?: string;
  contact_id?: string;
  property_id?: string;
}

export type { CRMRequestMeta as ReservationRequestMeta, PaginatedResult as PaginatedReservationResult, PaginationOptions as ReservationPaginationOptions };

/**
 * (Calendar, 2026-10-06) GET /reservations/calendar — the Little Hotelier-style front-desk
 * board: one row per unit, one column per night. `from` is the first night shown; `days`
 * how many (7 / 14 / 28 on screen, up to 31 accepted so a month view stays possible).
 */
export const CalendarQuerySchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-10-06.')
    .refine((s) => {
      const d = new Date(`${s}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= '2000-01-01' && s < '2100-01-01';
    }, 'That is not a real date.')
    .optional(),
  days: z.coerce.number().int().min(1).max(31).default(28),
});
export type CalendarQueryDTO = z.infer<typeof CalendarQuerySchema>;

export interface CalendarUnit {
  id: string;
  code: string;
  name: string;
  type: string;
  status: string;
  building_name: string | null;
}

export interface CalendarBooking {
  id: string;
  room_id: string;
  check_in_date: string;
  check_out_date: string;
  status: z.infer<typeof ReservationStatusEnum>;
  source: z.infer<typeof ReservationSourceEnum>;
  guest_name: string | null;
  /** Who the stay is for, LH-style "Company, Guest": the billing contact, else the guest's company. */
  company_name: string | null;
  /** True while a live stay still owes money — the board's "incomplete payment" corner. */
  payment_incomplete: boolean;
  /** (Round 11) Everything paid went back and the agreed total is P0 — drawn differently. */
  fully_refunded: boolean;
}

/**
 * A night the unit cannot be sold that is not a booking. `from` / `to` are half-open like a
 * stay; null means "before / after anything on screen" (a unit closed with no end date).
 */
export interface CalendarClosure {
  room_id: string;
  kind: 'REPAIR' | 'MAINTENANCE' | 'OUT_OF_SERVICE' | 'HOLD';
  from: string | null;
  to: string | null;
  label: string;
  /** The work order behind a REPAIR, so the board can link to it. */
  ref_id: string | null;
}

export interface CalendarView {
  from: string;
  /** Exclusive: the morning after the last night shown. */
  to: string;
  today: string;
  units: CalendarUnit[];
  bookings: CalendarBooking[];
  closures: CalendarClosure[];
}

/**
 * (Calendar drag, 2026-10-06) GET /reservations/:id/move-preview — "what would this move do?"
 * before anything is saved. Dates are 'YYYY-MM-DD'; anything left out stays as it is.
 */
const DayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-10-06.');
export const MovePreviewQuerySchema = z.object({
  room_id: z.string().uuid().optional(),
  check_in_date: DayString.optional(),
  check_out_date: DayString.optional(),
});
export type MovePreviewQueryDTO = z.infer<typeof MovePreviewQuerySchema>;

/** (Review 2026-12) The money side of a check-out — see ReservationsService.checkoutMoney. Thebe. */
export interface CheckoutMoney {
  currency: string;
  /** Still owed as the booking stands. */
  outstanding: number;
  /** What the nights past the booking come to; null when there are none or they can't be billed. */
  extra_amount: number | null;
  /** What would be owed once those nights are billed. */
  outstanding_with_extra: number | null;
  /** Why the extra nights can't be billed (another booking is on them, no price…). */
  extra_problem: string | null;
}

/** (Desk) GET /reservations/free-units — what can be booked for these nights, and for how much. */
export const FreeUnitsQuerySchema = z
  .object({ check_in_date: DayString, check_out_date: DayString })
  .refine((d) => d.check_in_date < d.check_out_date, {
    message: 'Check-out date must be after check-in date',
    path: ['check_out_date'],
  })
  .refine((d) => withinStayLimit(new Date(d.check_in_date), new Date(d.check_out_date)), {
    message: STAY_TOO_LONG_MESSAGE,
    path: ['check_out_date'],
  });
export type FreeUnitsQueryDTO = z.infer<typeof FreeUnitsQuerySchema>;

export interface FreeUnit {
  id: string;
  code: string;
  name: string;
  type: string;
  capacity: number;
  building_name: string | null;
  housekeeping_status: string;
  /** Thebe, VAT included, at today's rates. Null when the unit type has no active rate plan. */
  total_amount: number | null;
}

export interface FreeUnits {
  nights: number;
  currency: string;
  units: FreeUnit[];
}

export interface MovePreview {
  /** False with a plain-English `reason` when the move would be refused. */
  allowed: boolean;
  reason: string | null;
  room_id: string;
  check_in_date: string;
  check_out_date: string;
  currency: string;
  /** What the booking is agreed at now, and would be after the move (same rule as the edit). */
  current_total: number | null;
  new_total: number | null;
  /** 'FOLIO' = an agreed total moves; 'PRICED' = nothing agreed yet, today's rate shown. */
  total_source: 'FOLIO' | 'PRICED';
  /** An in-house guest changing unit: the vacated unit gets a cleaning job. */
  opens_cleaning_task: boolean;
  /**
   * (Round 11) Money received so far (net of refunds), so the confirm box can say whether the
   * guest will owe money or be due a refund once the move lands — not just how the price moves.
   */
  paid_amount: number;
}
