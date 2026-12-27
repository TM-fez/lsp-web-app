import { todayInPropertyTZ } from '../../core/time.js';
import { CheckinsRepository } from './checkins.repository.js';
import { AppError } from '../../core/errors/AppError.js';
import { describeThebe } from '../../core/money/folio.js';
import { logger } from '../../core/logger.js';
import type { OccupancyRow } from '../../db/types.js';
import type { CheckoutMoney } from '../reservations/reservations.types.js';
import type {
  OccupancyFilters,
  OccupancyPaginationOptions,
  PaginatedOccupancyResult,
  OccupancyRequestMeta,
  CreateCheckInDTO,
  CheckOutDTO,
  CheckoutPreview,
} from './checkins.types.js';

/** The one thing check-in/out needs from the money side — see ReservationsService.ensureReceivable. */
export interface ReceivableEnsurer {
  ensureReceivable(reservationId: string, meta: OccupancyRequestMeta): Promise<void>;
  /** (N12-1) Bring the booking's arrival forward to the day the guest really arrived. */
  moveArrivalForEarlyCheckIn?(reservationId: string, arrivalDay: string, meta: OccupancyRequestMeta): Promise<void>;
  /** (Review 2026-12) What is owed at check-out, and billing nights stayed past the booking. */
  checkoutMoney?(reservationId: string, day: string, dueDay: string): Promise<CheckoutMoney>;
  chargeExtraNights?(reservationId: string, day: string, meta: OccupancyRequestMeta): Promise<void>;
}

export class CheckinsService {
  // `receivables` is optional so unit tests can build the service with a repository alone.
  constructor(
    private readonly repository: CheckinsRepository,
    private readonly receivables?: ReceivableEnsurer,
  ) {}

  /**
   * A guest in the house (or just out of it) who owes money must be on the books as
   * owing it: an unpaid stay that was never invoiced — pay-later, a walk-in — is exactly
   * the debt nobody chases. Best-effort by design: refusing to check a guest in or out
   * because the accounting hiccuped would be the wrong trade, and the next touch (or the
   * backfill) reconciles anything missed.
   */
  private async keepReceivable(reservationId: string, meta: OccupancyRequestMeta): Promise<void> {
    if (!this.receivables) return;
    try {
      await this.receivables.ensureReceivable(reservationId, meta);
    } catch (err) {
      logger.error({ err, reservationId }, '[checkins] could not reconcile the receivable');
    }
  }

  async getOccupancyById(id: string): Promise<OccupancyRow> {
    const occupancy = await this.repository.findById(id);
    if (!occupancy) {
      throw AppError.notFound(`Occupancy with id ${id} not found`);
    }
    return occupancy;
  }

  async listOccupancy(
    filters: OccupancyFilters,
    pagination: OccupancyPaginationOptions
  ): Promise<PaginatedOccupancyResult<OccupancyRow>> {
    return this.repository.findPaginated(filters, pagination);
  }

  async listActive(propertyId?: string): Promise<OccupancyRow[]> {
    return this.repository.findActive(propertyId);
  }

  async checkIn(dto: CreateCheckInDTO, meta: OccupancyRequestMeta): Promise<OccupancyRow> {
    const reservation = await this.repository.findReservation(dto.reservation_id);
    if (!reservation) {
      throw AppError.notFound(`Reservation with id ${dto.reservation_id} not found`);
    }

    // A guest at the door may check in whether or not they have paid (owner decision
    // 2026-09-07, amending invariant 3). Some clients settle after the stay, and
    // refusing them at the desk did not collect the money — it just meant the booking
    // never got made, so the room they slept in read as free to everyone else.
    //
    // A WHITELIST, not a status test, so a new reservation status has to be considered
    // here rather than silently inheriting the right to check in.
    if (reservation.status !== 'PENDING' && reservation.status !== 'CONFIRMED') {
      throw AppError.conflict(
        reservation.status === 'BLOCKED'
          ? 'This is an imported Booking.com block — claim it to a guest before checking them in.'
          : reservation.status === 'CHECKED_IN'
            ? 'This guest is already checked in.'
            : `A ${reservation.status.toLowerCase().replace('_', ' ')} booking cannot be checked in.`
      );
    }

    const room = await this.repository.findRoom(reservation.room_id);
    if (!room) {
      throw AppError.conflict('Reservation room no longer exists');
    }

    // Room must be available — this also prevents double occupancy.
    if (room.status !== 'AVAILABLE') {
      throw AppError.conflict(`Room is not available for check-in (current status: ${room.status})`);
    }

    // Readiness gate: a vacated-but-not-yet-cleaned unit cannot take a guest.
    if (room.housekeeping_status !== 'READY') {
      throw AppError.conflict(
        'This unit isn’t ready yet — housekeeping hasn’t finished with it. Mark it ready first, or move the guest to a clean unit.'
      );
    }

    // (Re-test round 3) Check-in accepted anything: a check-in 40 days before the stay, a
    // time far in the past, 500 guests in a 2-person unit. Arrival may be a day early
    // (late-night arrivals, early check-in), never after the stay has ended.
    const today = todayInPropertyTZ();
    if (today < addDays(reservation.check_in_day, -1)) {
      throw AppError.conflict(`This stay starts on ${reservation.check_in_day} — check the guest in on arrival.`);
    }
    if (today >= reservation.check_out_day) {
      throw AppError.conflict('This stay has already ended — it can no longer be checked in.');
    }
    if (dto.checked_in_at) {
      const at = todayInPropertyTZ(dto.checked_in_at);
      if (at > today) throw AppError.badRequest('The check-in time can’t be in the future.');
      if (at < addDays(reservation.check_in_day, -1)) {
        throw AppError.badRequest('The check-in time is before this stay begins.');
      }
    }
    if (room.capacity != null && dto.guest_count > room.capacity) {
      throw AppError.badRequest(`This unit sleeps ${room.capacity}. Check the number of guests.`);
    }

    // (Round 12, N12-1) Arriving early means the guest is in the unit from tonight (or from
    // the back-dated arrival), so the booking's arrival moves to that day BEFORE the check-in
    // is written — refused if another booking holds those nights. Leaving it on tomorrow let
    // staff and the public page sell tonight on top of an in-house guest.
    const arrivalDay = dto.checked_in_at ? todayInPropertyTZ(dto.checked_in_at) : today;
    if (arrivalDay < reservation.check_in_day && this.receivables?.moveArrivalForEarlyCheckIn) {
      await this.receivables.moveArrivalForEarlyCheckIn(reservation.id, arrivalDay, meta);
    }

    let occupancy: OccupancyRow;
    try {
      occupancy = await this.repository.checkIn(
        {
          reservationId: reservation.id,
          roomId: reservation.room_id,
          guestCount: dto.guest_count,
          notes: dto.notes ?? null,
          checkedInAt: dto.checked_in_at,
        },
        meta
      );
    } catch (err) {
      // Two check-ins at once: the occupancy unique indexes let one through (re-test 3:
      // the loser used to get a 500).
      if ((err as { code?: string })?.code === '23505') {
        throw AppError.conflict('This guest has just been checked in, or the unit was just taken. Refresh to see the latest.');
      }
      throw err;
    }
    await this.keepReceivable(reservation.id, meta);
    return occupancy;
  }

  /** (Review 2026-12) What the desk should know before pressing Check out. Read-only. */
  async previewCheckOut(occupancyId: string, at: Date = new Date()): Promise<CheckoutPreview> {
    const occupancy = await this.getOccupancyById(occupancyId);
    if (occupancy.status === 'CHECKED_OUT') {
      throw AppError.conflict('Occupancy has already been checked out');
    }
    const preview = await this.checkoutFacts(occupancy.reservation_id, todayInPropertyTZ(at));
    if (!preview) throw AppError.notFound('The booking for this stay no longer exists.');
    return preview;
  }

  private async checkoutFacts(reservationId: string, day: string): Promise<CheckoutPreview | null> {
    const reservation = await this.repository.findReservation(reservationId);
    if (!reservation || !this.receivables?.checkoutMoney) return null;
    const due = reservation.check_out_day;
    const money = await this.receivables.checkoutMoney(reservationId, day, due);
    return {
      due_day: due,
      checkout_day: day,
      nights_over: Math.max(0, daysBetween(due, day)),
      nights_unused: Math.max(0, daysBetween(day, due)),
      ...money,
    };
  }

  /**
   * (Review 2026-12) Check-out used to be silent about money: a guest who owed P3,420 and had
   * stayed an extra night was checked out with one tap, the night was never billed, and it could
   * not be put right afterwards (a finished stay can't be moved). Now, like closing a booked unit
   * or a full refund, it is a QUESTION — a 409 the desk answers, never a refusal: a guest may
   * leave owing money (invariant 3), and staff may let extra nights go. Both answers are audited.
   */
  private async askBeforeCheckOut(
    occupancy: OccupancyRow,
    dto: CheckOutDTO,
    day: string,
    meta: OccupancyRequestMeta
  ): Promise<Record<string, unknown> | undefined> {
    const facts = await this.checkoutFacts(occupancy.reservation_id, day);
    if (!facts) return undefined;
    const ask = (message: string) => new AppError(409, 'Checkout Question', message);
    const over = facts.nights_over;

    if (over > 0 && !dto.extra_nights) {
      throw ask(
        `This guest was due to leave on ${facts.due_day} and stayed ${over} more night${over === 1 ? '' : 's'}. Charge for ${over === 1 ? 'it' : 'them'}, or check out without charging?`
      );
    }
    const charge = over > 0 && dto.extra_nights === 'CHARGE';
    if (charge && facts.extra_problem) {
      throw AppError.conflict(`The extra nights can’t be charged: ${facts.extra_problem}`);
    }
    const owes = charge ? facts.outstanding_with_extra ?? facts.outstanding : facts.outstanding;
    if (owes > 0 && !dto.confirm_unpaid) {
      throw ask(
        `This guest still owes ${describeThebe(owes)}. Take the payment first, or check out and collect it later?`
      );
    }
    if (charge) await this.receivables!.chargeExtraNights!(occupancy.reservation_id, day, meta);
    return {
      ...(over > 0 ? { extra_nights: over, extra_nights_answer: dto.extra_nights } : {}),
      ...(owes > 0 ? { left_owing: owes } : {}),
    };
  }

  async checkOut(occupancyId: string, dto: CheckOutDTO, meta: OccupancyRequestMeta): Promise<OccupancyRow> {
    const occupancy = await this.getOccupancyById(occupancyId);

    if (occupancy.status === 'CHECKED_OUT') {
      throw AppError.conflict('Occupancy has already been checked out');
    }

    const checkedOutAt = dto.checked_out_at ?? new Date();
    if (checkedOutAt < occupancy.checked_in_at) {
      throw AppError.badRequest('Cannot check out before check-in time');
    }
    // (R6 item 19) A check-out dated 2099 was accepted, so the stay read as running for
    // decades. Same rule as check-in: judged by the Gaborone day, never later than today.
    if (todayInPropertyTZ(checkedOutAt) > todayInPropertyTZ()) {
      throw AppError.badRequest('The check-out time can’t be in the future.');
    }

    const answers = await this.askBeforeCheckOut(occupancy, dto, todayInPropertyTZ(checkedOutAt), meta);

    const updated = await this.repository.checkOut(
      occupancy.id,
      occupancy.reservation_id,
      occupancy.room_id,
      checkedOutAt,
      dto.notes,
      meta,
      ...(answers ? [answers] : [])
    );
    if (!updated) {
      throw AppError.notFound(`Failed to check out occupancy with id ${occupancyId}`);
    }
    await this.keepReceivable(occupancy.reservation_id, meta);
    return updated;
  }
}

/** Whole days from one YYYY-MM-DD to another (negative when `to` is earlier). */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** YYYY-MM-DD shifted by whole days (calendar arithmetic, no timezone involved). */
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
