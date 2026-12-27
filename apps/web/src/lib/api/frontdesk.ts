import { api } from './client';

export async function checkIn(reservationId: string, guestCount = 1): Promise<void> {
  await api.post('/checkins', { reservation_id: reservationId, guest_count: guestCount });
}

/** What the desk should know before checking a guest out. Money in thebe. */
export interface CheckoutPreview {
  due_day: string;
  checkout_day: string;
  nights_over: number;
  nights_unused: number;
  currency: string;
  outstanding: number;
  extra_amount: number | null;
  outstanding_with_extra: number | null;
  extra_problem: string | null;
}

export interface CheckoutAnswers {
  extra_nights?: 'CHARGE' | 'WAIVE';
  confirm_unpaid?: boolean;
}

export async function previewCheckOut(occupancyId: string): Promise<CheckoutPreview> {
  const { data } = await api.get<CheckoutPreview>(`/checkins/${occupancyId}/checkout-preview`);
  return data;
}

export async function checkOut(occupancyId: string, answers: CheckoutAnswers = {}): Promise<void> {
  await api.post(`/checkins/${occupancyId}/checkout`, answers);
}
