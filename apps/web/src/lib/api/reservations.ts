import { api } from './client';
import { idempotencyConfig, wasReplayed } from './idempotency';
import type { Paginated, Reservation, ReservationStatus, ReservationSource, PaymentMethod, ReservationFolio, CalendarView, MovePreview } from '@/types';

export interface ReservationListParams {
  search?: string;
  status?: ReservationStatus;
  /** `past` = left, or the leaving day has come; `current` = the rest. */
  stage?: 'past' | 'current';
  source?: ReservationSource;
  room_id?: string;
  contact_id?: string;
  property_id?: string;
  page?: number;
}

export interface CreateReservationInput {
  contact_id: string;
  room_id: string;
  check_in_date: string; // YYYY-MM-DD
  check_out_date: string; // YYYY-MM-DD
  notes?: string | null;
  source?: ReservationSource;
  // CRM (A4): who arranged the booking + who the invoice goes to (both optional).
  booking_coordinator_id?: string | null;
  billing_contact_id?: string | null;
}

export type UpdateReservationInput = Partial<CreateReservationInput>;

export const RESERVATION_LIST_LIMIT = 100;

export async function listReservations(params?: ReservationListParams): Promise<Paginated<Reservation>> {
  const { data } = await api.get<Paginated<Reservation>>('/reservations', {
    params: { limit: RESERVATION_LIST_LIMIT, ...params },
  });
  return data;
}

// Status is intentionally never sent: the server forces PENDING on create. CONFIRMED is
// reached only through one of the three sanctioned server paths (payment, confirming
// without payment, or claiming an OTA block) — never by a client setting it.
export async function createReservation(input: CreateReservationInput): Promise<Reservation> {
  const { data } = await api.post<Reservation>('/reservations', input);
  return data;
}

export async function updateReservation(id: string, input: UpdateReservationInput): Promise<Reservation> {
  const { data } = await api.patch<Reservation>(`/reservations/${id}`, input);
  return data;
}

// DELETE = cancel (sets status CANCELLED); the server rejects this for
// CHECKED_IN / CHECKED_OUT / already-CANCELLED reservations.
// Tier 1 of the OTA contact-info plan: attach a real guest contact to an imported
// Booking.com block; the server promotes it to CONFIRMED (check-in-able, invoiceable).
export async function claimOtaBooking(id: string, contactId: string): Promise<Reservation> {
  const { data } = await api.post<Reservation>(`/reservations/${id}/claim`, { contact_id: contactId });
  return data;
}

export async function cancelReservation(id: string): Promise<Reservation> {
  const { data } = await api.delete<Reservation>(`/reservations/${id}`);
  return data;
}

// Permanently remove a CANCELLED booking from the lists (server soft-deletes it:
// the row is kept for audit but hidden everywhere). Rejected for any other status.
export async function removeReservation(id: string): Promise<void> {
  await api.delete(`/reservations/${id}/remove`);
}

export interface MarkPaidInput {
  method: PaymentMethod;
  /** Thebe. Omit to charge the booking's full priced total (discount applied). */
  amount?: number;
  reference?: string | null;
  note?: string | null;
  /** Send the guest their receipt, when they have an email address. */
  email_receipt?: boolean;
}

// Record a payment taken at the desk against a PENDING booking so it reaches
// CONFIRMED. This is the only route from "the guest paid" to a confirmed booking for
// a reservation that already exists — the cockpit's booking flow always creates a new
// one, so public-site bookings had no way to be settled before this.
export async function markReservationPaid(
  id: string,
  input: MarkPaidInput,
  idempotencyKey?: string
): Promise<Reservation & { replayed: boolean }> {
  const res = await api.post<Reservation>(`/reservations/${id}/mark-paid`, input, idempotencyConfig(idempotencyKey));
  // `replayed`: the server returned the stored answer to an identical earlier request (R6).
  return { ...res.data, replayed: wasReplayed(res.headers) };
}

// The booking's money: total / paid / outstanding, derived from its invoices. Gated on
// reservations.read, not a payments permission — this reports money, it never moves any.
/** One booking by id (R9 — so a finance list can open it in place). */
export async function getReservation(id: string): Promise<Reservation> {
  const { data } = await api.get<Reservation>(`/reservations/${id}`);
  return data;
}

export async function getReservationFolio(id: string): Promise<ReservationFolio> {
  const { data } = await api.get<ReservationFolio>(`/reservations/${id}/folio`);
  return data;
}

// Confirm a stay with no money in hand (owner decision 2026-09-07). Some clients settle
// after the stay, and refusing to confirm them never collected the money — it just meant
// the booking was never made, so the unit read as free to everyone else.
export async function confirmReservation(id: string, note?: string): Promise<Reservation> {
  const { data } = await api.post<Reservation>(`/reservations/${id}/confirm`, note ? { note } : {});
  return data;
}

// Record that a confirmed guest never arrived. No body: the booking id and the
// calendar say everything, and the server enforces that the arrival day has passed.
export async function markReservationNoShow(id: string): Promise<Reservation> {
  const { data } = await api.post<Reservation>(`/reservations/${id}/no-show`, {});
  return data;
}

export interface SetDiscountInput {
  discount_type: 'PERCENT' | 'FIXED';
  discount_value: number; // percent points, or thebe for FIXED
  discount_reason?: string | null;
}

export async function setDiscount(id: string, input: SetDiscountInput): Promise<Reservation> {
  const { data } = await api.post<Reservation>(`/reservations/${id}/discount`, input);
  return data;
}

export async function approveDiscount(id: string): Promise<Reservation> {
  const { data } = await api.post<Reservation>(`/reservations/${id}/discount/approve`, {});
  return data;
}

export async function removeDiscount(id: string): Promise<Reservation> {
  const { data } = await api.delete<Reservation>(`/reservations/${id}/discount`);
  return data;
}

export interface ReservationPricing {
  priceable: true;
  currency: string;
  nights: number;
  base_amount: number;
  discount: {
    type: 'PERCENT' | 'FIXED';
    value: number;
    reason: string | null;
    approved: boolean;
    amount: number; // thebe off the pre-VAT subtotal (0 until approved)
    off_total: number; // what the guest saves on the VAT-inclusive total
  } | null;
  subtotal: number;
  tax_rate_bps: number;
  tax_amount: number;
  total_amount: number;
  deposit_pct: number;
  deposit_amount: number;
}

export interface ReservationNotPriceable {
  priceable: false;
  reason: string;
  nights: number;
}

export async function getReservationPricing(
  id: string,
): Promise<ReservationPricing | ReservationNotPriceable> {
  const { data } = await api.get<ReservationPricing | ReservationNotPriceable>(
    `/reservations/${id}/pricing`,
  );
  return data;
}

export interface FreeUnit {
  id: string;
  code: string;
  name: string;
  type: string;
  capacity: number;
  building_name: string | null;
  housekeeping_status: string;
  /** Thebe, VAT included, at today's rates. Null when this kind of unit has no price set. */
  total_amount: number | null;
}

/** What a new booking could take for these nights, with prices. */
export async function getFreeUnits(params: {
  check_in_date: string;
  check_out_date: string;
}): Promise<{ nights: number; currency: string; units: FreeUnit[] }> {
  const { data } = await api.get('/reservations/free-units', { params });
  return data;
}

/** (Calendar) The front-desk board for the active property: `days` nights from `from`. */
export async function getCalendar(from: string, days: number): Promise<CalendarView> {
  const { data } = await api.get<CalendarView>('/reservations/calendar', { params: { from, days } });
  return data;
}

/** (Calendar drag) What moving a booking would do — checks and price — before anything is saved. */
export async function getMovePreview(
  id: string,
  change: { room_id?: string; check_in_date?: string; check_out_date?: string }
): Promise<MovePreview> {
  const { data } = await api.get<MovePreview>(`/reservations/${id}/move-preview`, { params: change });
  return data;
}
