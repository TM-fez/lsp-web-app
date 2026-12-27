import type { Transaction } from 'kysely';
import type { Database } from '../../db/types.js';
import { logger } from '../logger.js';

/**
 * (091) Cash belongs to a named person from the moment it is taken until Accounts has counted
 * it. Called by every path that settles a CASH payment, inside that payment's transaction, so
 * there is no way to record cash without saying who has it.
 */
export async function recordCashTaken(
  trx: Transaction<Database>,
  p: { intentId: string; reservationId: string | null; roomId: string | null; amount: number },
  heldBy: string
): Promise<void> {
  const property = p.roomId
    ? await trx
        .selectFrom('rooms as rm')
        .innerJoin('buildings as b', 'b.id', 'rm.building_id')
        .select('b.property_id')
        .where('rm.id', '=', p.roomId)
        .executeTakeFirst()
    : undefined;
  if (!property) {
    // The payment itself is still recorded; only the custody line has nowhere to live.
    logger.warn({ intentId: p.intentId }, '[cash] cash taken with no property — not tracked in hand');
    return;
  }
  await trx
    .insertInto('cash_takings')
    .values({
      payment_intent_id: p.intentId,
      reservation_id: p.reservationId,
      property_id: property.property_id,
      amount: p.amount,
      held_by: heldBy,
    })
    .onConflict((oc) => oc.column('payment_intent_id').doNothing())
    .execute();
}
