import { sql, type RawBuilder } from 'kysely';
import { propertyToday } from '../time.js';

/**
 * (Review 2026-12) The one definition of "a guest is still in this unit tonight, whatever
 * their booking says" — the overstay.
 *
 * Search has known about overstays since D06; the booking check never did. So a unit whose
 * guest was due out yesterday and never left read as taken in search, while both the front
 * desk and the public /stay page could book it for tonight on top of them. Every "is it free"
 * reader now asks here, the way they already share `repairWindows.ts` (the D01 lesson).
 *
 * A guest due out TODAY does not count. Their unit is meant to be sold tonight — same-day
 * check-out / check-in is legal (invariant 4) — and check-in itself refuses a unit that is
 * still occupied or not yet clean. Counting them would stop the desk booking any unit that
 * turns over today. Once their day has passed and they are still in there, it is an overstay.
 *
 * `occ` must be the alias of the occupancy table in the surrounding query.
 */
export const STILL_IN_TONIGHT = sql`occ.deleted_at IS NULL AND occ.status = 'CHECKED_IN'
  AND NOT EXISTS (SELECT 1 FROM reservations due
                   WHERE due.id = occ.reservation_id AND due.check_out_date = ${propertyToday()})`;

/**
 * True when someone is still in `roomRef` and [checkIn, checkOut) includes tonight. Bounded to
 * tonight on purpose (D06): when an overstaying guest will leave is a guess, and blocking the
 * future on a guess once made the whole house look full. `exceptReservationId` is the booking
 * being edited — a guest never blocks their own stay.
 */
export function occupiedTonight(
  roomRef: RawBuilder<unknown>,
  checkIn: Date | string | RawBuilder<unknown>,
  checkOut: Date | string | RawBuilder<unknown>,
  exceptReservationId?: string
): RawBuilder<boolean> {
  return sql<boolean>`((${checkIn})::date <= ${propertyToday()} AND (${checkOut})::date > ${propertyToday()}
    AND EXISTS (
      SELECT 1 FROM occupancy occ
       WHERE occ.room_id = ${roomRef} AND ${STILL_IN_TONIGHT}
         AND (${exceptReservationId ?? null}::uuid IS NULL OR occ.reservation_id <> ${exceptReservationId ?? null}::uuid)))`;
}
