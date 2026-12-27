import type { Kysely, Transaction } from 'kysely';
import type { Database, ReservationRow } from '../../db/types.js';
import { AppError } from '../../core/errors/AppError.js';
import { todayInPropertyTZ } from '../../core/time.js';
import { monthlySchedule, scheduleStatus } from '../../core/money/longStay.js';
import { activeChargesTotal, moveAgreedTotal } from '../../core/money/stayTotal.js';
import { describeThebe, paidToDate } from '../../core/money/folio.js';
import type { ContactViewer } from '../../core/scope/contactScope.js';
import { PricingRepository } from '../pricing/pricing.repository.js';
import { PricingService } from '../pricing/pricing.service.js';
import { ReservationsRepository } from '../reservations/reservations.repository.js';
import { isReservationOverlapError, ReservationsService } from '../reservations/reservations.service.js';
import { RoomsRepository } from '../rooms/rooms.repository.js';
import { StaysRepository } from './stays.repository.js';
import type {
  AddChargeDTO,
  NewPastStayDTO,
  RecordStayDTO,
  SetPriceDTO,
  StayBill,
  StaysRequestMeta,
  WaiveChargeDTO,
  WriteOffDTO,
} from './stays.types.js';

/** Anyone who can edit bookings may undo for a week; after that, a manager. */
export const UNDO_DAYS = 7;
const DAY = 86_400_000;
const day = (d: Date) => d.toISOString().slice(0, 10);
const midnight = (d: string) => new Date(`${d}T00:00:00Z`);

/** Every read and write through ONE connection: nothing here borrows a second while holding a lock. */
function bookingsOn(db: Kysely<Database>) {
  const repository = new ReservationsRepository(db);
  const service = new ReservationsService(repository, new RoomsRepository(db), new PricingService(new PricingRepository(db)));
  return { repository, service };
}

/**
 * (091) Stays that already happened, and the parts of a bill that aren't nights.
 *
 * The app could only describe a stay while it was going on. A booking nobody checked in could
 * never become "they stayed", so real stays — and their money — ended as cancelled bookings.
 */
export class StaysService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly repo: StaysRepository = new StaysRepository(db)
  ) {}

  needsAnswer(propertyId: string) {
    return this.repo.needsAnswer(propertyId);
  }

  stayInUnit(roomId: string) {
    return this.repo.stayInUnit(roomId);
  }

  overrides(propertyId: string, page: number, limit: number) {
    return this.repo.overrides(propertyId, page, limit);
  }

  /** "They stayed": turn a booking nobody checked in into the finished stay it was. */
  async recordStay(id: string, dto: RecordStayDTO, meta: StaysRequestMeta): Promise<ReservationRow> {
    return this.db.transaction().execute(async (trx) => {
      const { repository, service } = bookingsOn(trx);
      const booking = await repository.findById(id);
      if (!booking) throw AppError.notFound('That booking could not be found.');
      const checkIn = dto.check_in_date ?? day(booking.check_in_date);
      const checkOut = dto.check_out_date ?? day(booking.check_out_date);
      this.assertPast(checkIn, checkOut);
      await this.assertUnitWasFree(trx, booking.room_id, checkIn, checkOut, id);

      const waiting = (now: ReservationRow) => {
        if (now.status !== 'PENDING' && now.status !== 'CONFIRMED') {
          throw AppError.conflict(
            now.status === 'CHECKED_IN'
              ? 'This guest is checked in — use Check out instead.'
              : `This booking is already ${now.status.toLowerCase().replace('_', ' ')}.`
          );
        }
      };
      try {
        // The real days first, through the ordinary locked edit, so the price follows them.
        await repository.update(
          id,
          { check_in_date: midnight(checkIn), check_out_date: midnight(checkOut), updated_by: meta.userId },
          meta,
          undefined,
          { validate: waiting, repriceStay: service.stayPricer() }
        );
      } catch (e) {
        if (isReservationOverlapError(e)) throw AppError.conflict('Another booking holds this unit on those nights. Check the unit and the dates.');
        throw e;
      }
      await service.ensureReceivable(id, meta);
      const done = await repository.update(
        id,
        {
          status: 'CHECKED_OUT',
          closed_from_status: booking.status as 'PENDING' | 'CONFIRMED',
          closed_at: new Date(),
          closed_how: 'PAST_STAY',
          updated_by: meta.userId,
        },
        meta,
        undefined,
        { reconcile: true }
      );
      await this.repo.recordFinishedOccupancy(
        trx,
        { reservationId: id, roomId: booking.room_id, checkIn, checkOut, guestCount: dto.guest_count, note: dto.note ?? null },
        meta
      );
      return done!;
    });
  }

  /**
   * A stay that was never in the app. Written straight as CHECKED_OUT: it never passes through
   * CONFIRMED, so invariant 3's short list of who may confirm is untouched. The money is priced
   * and owed like any stay; the payment is then recorded on the booking as usual.
   */
  async recordNewPastStay(
    dto: NewPastStayDTO,
    meta: StaysRequestMeta,
    propertyId: string,
    viewer: ContactViewer
  ): Promise<ReservationRow> {
    this.assertPast(dto.check_in_date, dto.check_out_date);
    return this.db.transaction().execute(async (trx) => {
      const { repository, service } = bookingsOn(trx);
      await repository.assertContactsVisible([dto.contact_id], viewer, 'That guest isn’t in your guest list. Choose or add the guest first.');
      if ((await repository.roomPropertyId(dto.room_id)) !== propertyId) {
        throw AppError.badRequest('That unit is not in this property.');
      }
      await this.assertUnitWasFree(trx, dto.room_id, dto.check_in_date, dto.check_out_date, null);
      const created = await repository.create(
        {
          contact_id: dto.contact_id,
          room_id: dto.room_id,
          check_in_date: midnight(dto.check_in_date),
          check_out_date: midnight(dto.check_out_date),
          source: dto.source,
          notes: dto.note ?? null,
          status: 'CHECKED_OUT',
          closed_at: new Date(),
          closed_how: 'PAST_STAY',
          created_by: meta.userId,
          updated_by: meta.userId,
        },
        meta
      );
      await service.ensureReceivable(created.id, meta);
      await this.repo.recordFinishedOccupancy(
        trx,
        {
          reservationId: created.id, roomId: dto.room_id, checkIn: dto.check_in_date, checkOut: dto.check_out_date,
          guestCount: dto.guest_count, note: null,
        },
        meta
      );
      return (await repository.findById(created.id))!;
    });
  }

  /** Put back a no-show or a recorded past stay, whoever (or whatever) closed it. */
  async undo(id: string, meta: StaysRequestMeta, isManager: boolean): Promise<ReservationRow> {
    return this.db.transaction().execute(async (trx) => {
      const { repository } = bookingsOn(trx);
      const booking = await repository.findById(id);
      if (!booking) throw AppError.notFound('That booking could not be found.');
      const undo = this.undoInfo(booking, isManager);
      if (!undo) throw AppError.conflict('There is nothing to undo on this booking.');
      if (!undo.allowed) {
        throw AppError.forbidden(`This was closed more than ${UNDO_DAYS} days ago, so a manager has to undo it.`);
      }
      const checkIn = day(booking.check_in_date);
      const checkOut = day(booking.check_out_date);
      const paid = (await paidToDate(trx, [id])).get(id) ?? 0;
      // A past stay typed in from nothing has no earlier state: undoing it cancels it. A booking
      // that has since been paid comes back confirmed — "waiting for money" would be untrue.
      const back =
        booking.closed_how === 'PAST_STAY' && !booking.closed_from_status
          ? 'CANCELLED'
          : paid > 0
            ? 'CONFIRMED'
            : booking.closed_from_status ?? 'CONFIRMED';

      if (back !== 'CANCELLED') {
        const taken = 'The unit has been used by another booking on those nights since, so this one can’t be put back. Make a new booking instead.';
        await this.repo.lockUnitHistory(trx, booking.room_id);
        if (await this.repo.sameNights(trx, booking.room_id, checkIn, checkOut, id)) throw AppError.conflict(taken);
        if (checkOut > todayInPropertyTZ() && (await repository.whatBlocks(booking.room_id, booking.check_in_date, booking.check_out_date, id))) {
          throw AppError.conflict(taken);
        }
      }
      if (booking.status === 'CHECKED_OUT') await this.repo.removeFinishedOccupancy(trx, id, meta);
      try {
        const restored = await repository.update(
          id,
          {
            status: back,
            closed_from_status: null,
            closed_at: null,
            closed_how: null,
            // Ask again, with the full time to answer — not straight back to a no-show tonight.
            night_check_asked_on: midnight(todayInPropertyTZ()),
            night_check_alerted_on: null,
            updated_by: meta.userId,
          },
          meta,
          undefined,
          {
            reconcile: true,
            validate: (now) => {
              if (now.status !== booking.status || now.closed_how !== booking.closed_how) {
                throw AppError.conflict('This booking just changed. Refresh and try again.');
              }
            },
          }
        );
        return restored!;
      } catch (e) {
        if (isReservationOverlapError(e)) {
          throw AppError.conflict('The unit has been booked for those nights since, so this one can’t be put back.');
        }
        throw e;
      }
    });
  }

  async bill(id: string, isManager: boolean): Promise<StayBill> {
    const { repository } = bookingsOn(this.db);
    const booking = await repository.findById(id);
    if (!booking) throw AppError.notFound('That booking could not be found.');
    const [charges, adjustments] = await Promise.all([this.repo.charges(id), this.repo.adjustments(id)]);
    const over = booking.status === 'CANCELLED' || booking.status === 'NO_SHOW';
    const schedule =
      booking.folio_total_amount == null || over
        ? []
        : monthlySchedule(day(booking.check_in_date), day(booking.check_out_date), booking.folio_total_amount);
    const paid = schedule.length ? ((await paidToDate(this.db, [id])).get(id) ?? 0) : 0;
    const undo = this.undoInfo(booking, isManager);
    return {
      charges,
      adjustments,
      written_off: adjustments
        .filter((a) => a.kind === 'WRITE_OFF')
        .reduce((sum, a) => sum + ((a.old_total ?? 0) - a.new_total), 0),
      schedule,
      due_now: schedule.length ? scheduleStatus(schedule, paid, todayInPropertyTZ()).due_now : 0,
      undo,
    };
  }

  async addCharge(id: string, dto: AddChargeDTO, meta: StaysRequestMeta): Promise<StayBill['charges'][number]> {
    const chargeId = await this.db.transaction().execute(async (trx) => {
      await this.agreePriceFirst(trx, id, meta);
      const row = await trx
        .insertInto('stay_charges')
        .values({ reservation_id: id, kind: dto.kind, description: dto.description || null, amount: dto.amount, created_by: meta.userId })
        .returning('id')
        .executeTakeFirstOrThrow();
      await moveAgreedTotal(
        trx,
        id,
        ({ total }) => {
          if (total == null) {
            throw AppError.badRequest('This stay has no price yet, so nothing can be added to its bill. Ask a manager to set the price first.');
          }
          return total + dto.amount;
        },
        `extra charge: ${dto.kind.toLowerCase().replace('_', ' ')}`,
        meta
      );
      await this.repo.audit(trx, 'CREATE', 'stay_charges', row.id, { reservation_id: id, ...dto }, meta);
      return row.id;
    });
    return (await this.repo.charges(id)).find((c) => c.id === chargeId)!;
  }

  async waiveCharge(chargeId: string, dto: WaiveChargeDTO, meta: StaysRequestMeta): Promise<void> {
    const peek = await this.repo.findCharge(chargeId);
    if (!peek) throw AppError.notFound('That charge could not be found.');
    await this.db.transaction().execute(async (trx) => {
      await moveAgreedTotal(
        trx,
        peek.reservation_id,
        async ({ total }) => {
          // Inside the booking's lock: of two people waiving the same line, one wins.
          const waived = await trx
            .updateTable('stay_charges')
            .set({ waived_at: new Date(), waived_by: meta.userId, waive_reason: dto.reason })
            .where('id', '=', chargeId)
            .where('waived_at', 'is', null)
            .returning('id')
            .executeTakeFirst();
          if (!waived) throw AppError.conflict('This charge has already been taken off.');
          return (total ?? 0) - peek.amount;
        },
        `extra charge waived: ${dto.reason}`,
        meta
      );
      await this.repo.audit(trx, 'UPDATE', 'stay_charges', chargeId, { waived: true, reason: dto.reason, amount: peek.amount }, meta);
    });
  }

  /** A manager's own price per night (VAT included). Any discount is replaced by it. */
  async setPrice(id: string, dto: SetPriceDTO, meta: StaysRequestMeta): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      const { from, to } = await moveAgreedTotal(
        trx,
        id,
        async ({ booking }) => {
          if (booking.status === 'CHECKED_OUT') {
            throw AppError.conflict('This stay is finished, so its price is fixed. Give a refund or write off what is owed instead.');
          }
          const row = await trx
            .selectFrom('reservations')
            .select(['check_in_date', 'check_out_date'])
            .where('id', '=', id)
            .executeTakeFirstOrThrow();
          const nights = Math.round((row.check_out_date.getTime() - row.check_in_date.getTime()) / DAY);
          return nights * dto.nightly_amount + (await activeChargesTotal(trx, id));
        },
        `price set by hand: ${dto.reason}`,
        meta,
        {
          set: {
            price_set_by_hand: true,
            discount_type: null, discount_value: null, discount_reason: null,
            discount_requested_by: null, discount_approved_by: null, discount_approved_at: null,
          },
          taxRateBps: await this.taxRate(trx, id),
        }
      );
      await this.repo.addAdjustment(trx, { reservation_id: id, kind: 'PRICE', old_total: from, new_total: to, reason: dto.reason }, meta);
    });
  }

  /** Give up on (part of) a debt: the agreed total comes down, so nobody chases it any more. */
  async writeOff(id: string, dto: WriteOffDTO, meta: StaysRequestMeta): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      const { from, to } = await moveAgreedTotal(
        trx,
        id,
        ({ total, paid }) => {
          const owed = Math.max(0, (total ?? 0) - paid);
          if (owed === 0) throw AppError.conflict('Nothing is owed on this booking, so there is nothing to write off.');
          if (dto.amount > owed) {
            throw AppError.badRequest(`Only ${describeThebe(owed)} is owed, so no more than that can be written off.`);
          }
          return total! - dto.amount;
        },
        `debt written off: ${dto.reason}`,
        meta
      );
      await this.repo.addAdjustment(trx, { reservation_id: id, kind: 'WRITE_OFF', old_total: from, new_total: to, reason: dto.reason }, meta);
    });
  }

  // ── the rules, once each ───────────────────────────────────────────────────────────────

  private assertPast(checkIn: string, checkOut: string): void {
    if (checkIn >= checkOut) throw AppError.badRequest('The leaving day must be after the arrival day.');
    if (checkOut > todayInPropertyTZ()) {
      throw AppError.badRequest('This stay isn’t over yet. If the guest is in the unit, check them in; if they left early, enter the day they really left.');
    }
  }

  private async assertUnitWasFree(
    trx: Transaction<Database>, roomId: string, checkIn: string, checkOut: string, exceptId: string | null
  ): Promise<void> {
    await this.repo.lockUnitHistory(trx, roomId);
    const other = await this.repo.sameNights(trx, roomId, checkIn, checkOut, exceptId);
    if (!other) return;
    throw AppError.conflict(
      other.status === 'BLOCKED'
        ? 'Booking.com has this unit booked on those nights. If this is that guest, open the Booking.com booking and claim it instead.'
        : `${other.guest_name} is already recorded in this unit on some of those nights. Check the unit and the dates.`
    );
  }

  private undoInfo(b: ReservationRow, isManager: boolean): { until: string; allowed: boolean } | null {
    // No-shows from before migration 091 have no `closed_at`; they were all confirmed bookings.
    if (b.status !== 'NO_SHOW' && !(b.status === 'CHECKED_OUT' && b.closed_how === 'PAST_STAY')) return null;
    const until = (b.closed_at ?? b.updated_at).getTime() + UNDO_DAYS * DAY;
    return { until: todayInPropertyTZ(new Date(until)), allowed: isManager || Date.now() <= until };
  }

  private async agreePriceFirst(trx: Transaction<Database>, id: string, meta: StaysRequestMeta): Promise<void> {
    const { repository, service } = bookingsOn(trx);
    const booking = await repository.findById(id);
    if (booking && booking.folio_total_amount == null && !['CANCELLED', 'NO_SHOW', 'BLOCKED'].includes(booking.status)) {
      await service.ensureReceivable(id, meta);
    }
  }

  private async taxRate(trx: Transaction<Database>, id: string): Promise<number | undefined> {
    const priced = await bookingsOn(trx).service.priceReservation(id);
    return priced.priceable ? priced.tax_rate_bps : undefined;
  }
}
