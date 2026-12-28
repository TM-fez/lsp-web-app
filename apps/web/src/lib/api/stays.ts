import { api } from './client';
import { idempotencyConfig } from './idempotency';
import type { Paginated, Reservation, ReservationSource, ReservationStatus } from '@/types';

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
  status: ReservationStatus;
  source: ReservationSource;
  occupancy_id: string | null;
  question: 'MISSED_ARRIVAL' | 'PAST_STAY' | 'STILL_IN';
  days_late: number;
  paid_amount: number;
  folio_total_amount: number | null;
  /** When the night check will mark it a no-show by itself; null = it never will. */
  closes_on: string | null;
}

export type ChargeKind = 'LAUNDRY' | 'EXTRA_CLEAN' | 'DAMAGE' | 'OTHER';

export interface StayCharge {
  id: string;
  kind: ChargeKind;
  description: string | null;
  amount: number;
  created_at: string;
  created_by_name: string | null;
  waived_at: string | null;
  waived_by_name: string | null;
  waive_reason: string | null;
}

export interface StayBill {
  charges: StayCharge[];
  adjustments: Array<{
    id: string;
    kind: 'PRICE' | 'WRITE_OFF';
    old_total: number | null;
    new_total: number;
    reason: string;
    created_at: string;
    created_by_name: string | null;
  }>;
  written_off: number;
  schedule: Array<{ due_on: string; nights: number; amount: number }>;
  due_now: number;
  undo: { until: string; allowed: boolean } | null;
}

export interface OverrideRow {
  id: string;
  kind: 'DISCOUNT' | 'WAIVED' | 'PRICE' | 'WRITE_OFF' | 'NIGHT_CHECK' | 'CASH_DIFFERENCE';
  at: string;
  by_name: string | null;
  reservation_id: string | null;
  guest_name: string | null;
  room_code: string | null;
  amount: number | null;
  reason: string | null;
}

export interface StayInUnit {
  reservation_id: string;
  guest_name: string;
  check_in_date: string;
  check_out_date: string;
  in_house: boolean;
}

export interface RecordStayInput {
  check_in_date?: string;
  check_out_date?: string;
  guest_count?: number;
  note?: string;
}

export interface NewPastStayInput {
  contact_id: string;
  room_id: string;
  check_in_date: string;
  check_out_date: string;
  guest_count: number;
  source: ReservationSource;
  note?: string;
}

export interface AddChargeInput {
  kind: ChargeKind;
  amount: number;
  description?: string;
}

export type GroupAnswer = 'STAYED' | 'NO_SHOW';

/** The most bookings one press may answer — the server's own limit. */
export const MAX_ANSWERS = 40;

/** What a group answer would do, or did, to one booking. */
export interface GroupAnswerRow {
  id: string;
  /** Why this one is not touched; null = it is (or will be) answered. */
  left_out: string | null;
  owed_amount: number;
}

export async function getNeedsAnswer(): Promise<NeedsAnswerRow[]> {
  const { data } = await api.get<{ data: NeedsAnswerRow[] }>('/stays/needs-answer');
  return data.data;
}

export async function getOverrides(page: number): Promise<Paginated<OverrideRow>> {
  const { data } = await api.get<Paginated<OverrideRow>>('/stays/overrides', { params: { page, limit: 50 } });
  return data;
}

export async function getStayInUnit(roomId: string): Promise<StayInUnit | null> {
  const { data } = await api.get<{ data: StayInUnit | null }>(`/stays/unit/${roomId}`);
  return data.data;
}

export async function getStayBill(id: string): Promise<StayBill> {
  const { data } = await api.get<StayBill>(`/stays/${id}/bill`);
  return data;
}

export async function recordStay(id: string, input: RecordStayInput): Promise<Reservation> {
  const { data } = await api.post<Reservation>(`/stays/${id}/stayed`, input);
  return data;
}

export async function previewAnswers(ids: string[], answer: GroupAnswer): Promise<GroupAnswerRow[]> {
  const { data } = await api.get<{ data: GroupAnswerRow[] }>('/stays/answer-preview', { params: { answer, ids: ids.join(',') } });
  return data.data;
}

export async function answerMany(ids: string[], answer: GroupAnswer): Promise<GroupAnswerRow[]> {
  // Only ever sent from the box that has just shown what is owed, so the question is answered.
  const { data } = await api.post<{ data: GroupAnswerRow[] }>('/stays/answer-many', { ids, answer, confirm_unpaid: true });
  return data.data;
}

export async function undoMany(ids: string[]): Promise<GroupAnswerRow[]> {
  const { data } = await api.post<{ data: GroupAnswerRow[] }>('/stays/undo-many', { ids });
  return data.data;
}

export async function recordPastStay(input: NewPastStayInput, key?: string): Promise<Reservation> {
  const { data } = await api.post<Reservation>('/stays/past', input, idempotencyConfig(key));
  return data;
}

export async function undoClosed(id: string): Promise<Reservation> {
  const { data } = await api.post<Reservation>(`/stays/${id}/undo`, {});
  return data;
}

export async function addCharge(id: string, input: AddChargeInput, key?: string): Promise<void> {
  await api.post(`/stays/${id}/charges`, input, idempotencyConfig(key));
}

export async function waiveCharge(chargeId: string, reason: string): Promise<void> {
  await api.post(`/stays/charges/${chargeId}/waive`, { reason });
}

export async function setStayPrice(id: string, input: { nightly_amount: number; reason: string }, key?: string): Promise<void> {
  await api.post(`/stays/${id}/price`, input, idempotencyConfig(key));
}

export async function writeOff(id: string, input: { amount: number; reason: string }, key?: string): Promise<void> {
  await api.post(`/stays/${id}/write-off`, input, idempotencyConfig(key));
}
