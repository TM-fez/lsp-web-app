import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../../db/types.js';
import { AppError } from '../errors/AppError.js';
import { reconcileReceivable } from '../../modules/invoices/invoices.receivable.js';
import { agreedTotal, describeThebe, lockReservation, paidToDate, type LockedReservation } from './folio.js';

interface Meta {
  userId: string;
  ip?: string;
  requestId?: string;
}

/** Extras on the bill that still count (waived ones stay listed, at zero). Thebe, VAT included. */
export async function activeChargesTotal(db: Kysely<Database>, reservationId: string): Promise<number> {
  const row = await db
    .selectFrom('stay_charges')
    .select(sql<string>`COALESCE(SUM(amount), 0)`.as('total'))
    .where('reservation_id', '=', reservationId)
    .where('waived_at', 'is', null)
    .executeTakeFirst();
  return Number(row?.total ?? 0);
}

/**
 * (091) Move a booking's agreed total for a reason a person gave — an extra, a waiver, a price a
 * manager set, a write-off — and bring its one open invoice into line, all in the caller's
 * transaction under the booking's row lock.
 *
 * One function on purpose. Every one of these is "the agreed total is now X because Y"; each
 * having its own copy of lock → read → write → audit → reconcile is how one of them would end up
 * forgetting the lock or the invoice.
 */
export async function moveAgreedTotal(
  trx: Transaction<Database>,
  reservationId: string,
  next: (now: { booking: LockedReservation; total: number | null; paid: number }) => number | Promise<number>,
  reason: string,
  meta: Meta,
  opts: { set?: Record<string, unknown>; taxRateBps?: number } = {}
): Promise<{ from: number | null; to: number }> {
  const booking = await lockReservation(trx, reservationId);
  if (!booking) throw AppError.notFound('That booking could not be found.');
  if (booking.status === 'CANCELLED' || booking.status === 'NO_SHOW') {
    throw AppError.conflict('This booking is over and owes nothing, so its bill can’t be changed.');
  }
  if (booking.status === 'BLOCKED') {
    throw AppError.conflict('This is an imported Booking.com block — claim it to a guest first.');
  }
  const total = await agreedTotal(trx, booking);
  const paid = (await paidToDate(trx, [reservationId])).get(reservationId) ?? 0;
  const to = await next({ booking, total, paid });
  if (to < 0) {
    throw AppError.conflict(
      `This would take the booking’s agreed price below zero (${describeThebe(to)}), because earlier refunds have already lowered it.`
    );
  }

  await trx
    .updateTable('reservations')
    .set({ ...opts.set, folio_total_amount: to, updated_by: meta.userId, updated_at: sql`now()` })
    .where('id', '=', reservationId)
    .execute();
  await trx.insertInto('audit_logs').values({
    request_id: meta.requestId ?? null,
    user_id: meta.userId,
    action: 'UPDATE',
    entity: 'reservations',
    entity_id: reservationId,
    diff: { folio_total_amount: to, from: total, reason },
    ip_address: meta.ip ?? null,
  }).execute();
  await reconcileReceivable(trx, reservationId, meta, {
    taxRateBps: opts.taxRateBps,
    currency: booking.folio_currency,
  });
  return { from: total, to };
}
