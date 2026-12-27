import type { Transaction } from 'kysely';
import { ReservationsRepository, type StayPricer } from './reservations.repository.js';
import { RoomsRepository } from '../rooms/rooms.repository.js';
import { PricingService } from '../pricing/pricing.service.js';
import { PricingRepository } from '../pricing/pricing.repository.js';
import { PaymentsService } from '../payments/payments.service.js';
import { AppError } from '../../core/errors/AppError.js';
import { logger } from '../../core/logger.js';
import { describeThebe, TERMINAL_RESERVATION_STATUSES } from '../../core/money/folio.js';
import { todayInPropertyTZ } from '../../core/time.js';
import type { ContactViewer } from '../../core/scope/contactScope.js';
import { assertStatusChange, assertStayChangeAllowed, stayChangeProblem } from './reservations.moveRules.js';
import { nightsBetween } from '../quotes/quotes.util.js';
import { buildReservationPricing, type ReservationPricing, type NotPriceable } from './reservations.pricing.js';
import type { UnitType } from '../pricing/pricing.types.js';
import type { Database, ReservationRow, NewReservation, UpdateReservation } from '../../db/types.js';
import type {
  ReservationFilters, 
  ReservationPaginationOptions, 
  PaginatedReservationResult, 
  ReservationRequestMeta,
  CreateReservationDTO,
  UpdateReservationDTO,
  SetDiscountDTO,
  ClaimOtaBookingDTO,
  MarkPaidDTO,
  ConfirmReservationDTO,
  ReservationListRow,
  ReservationFolio,
  CalendarQueryDTO,
  FreeUnits,
  FreeUnitsQueryDTO,
  CalendarView,
  CalendarClosure,
  MovePreviewQueryDTO,
  MovePreview,
  CheckoutMoney,
} from './reservations.types.js';

/**
 * True when an error is the `reservations_no_overlap` exclusion constraint firing —
 * i.e. two bookings raced past the availability pre-check and the database caught
 * the overlap. This is the storage-layer guarantee behind "no double-bookings, ever".
 */
export function isReservationOverlapError(e: unknown): boolean {
  const err = e as { code?: string; constraint?: string };
  return err?.code === '23P01' && err?.constraint === 'reservations_no_overlap';
}

/** (Audit H-2) A guest you can't see answers like one that doesn't exist. */
const GUEST_NOT_FOUND = 'That guest isn’t in your guest list. Choose or add the guest first.';

const HAND_PRICED =
  'A manager has set this booking’s price by hand, so a discount can’t change it. Ask them to set a new price instead.';

export class ReservationsService {
  // rooms + pricing are optional so unit tests can construct the service with just
  // a repository; the live router (reservations.routes) always wires them in, which
  // is what GET /:id/pricing needs. payments is wired the same way and backs
  // POST /:id/mark-paid — see markPaid(). (quotes/holds/invoices used to be injected
  // here too, to be driven one transaction at a time; the desk payment is now ONE
  // transaction inside PaymentsRepository.recordDeskPayment, so they are gone.)
  constructor(
    private readonly repository: ReservationsRepository,
    private readonly rooms?: RoomsRepository,
    private readonly pricing?: PricingService,
    private readonly payments?: PaymentsService,
  ) {}

  /**
   * Price a booking and apply its (approved) discount — this is what turns a
   * recorded discount into a real amount due. Prices the room's stay off its
   * active rate plan, then discounts it the same way a quote discounts a stay.
   * Returns { priceable: false } when the room type has no active rate plan,
   * so the drawer degrades gracefully instead of erroring.
   */
  async priceReservation(id: string, activePropertyId?: string): Promise<ReservationPricing | NotPriceable> {
    const reservation = await this.getReservationById(id, activePropertyId);
    return this.priceStay(reservation, reservation);
  }

  /**
   * Price a stay shape (room + dates) at TODAY's rate card, carrying the booking's own
   * discount. Split out of priceReservation so an edit can price the stay as it WAS as
   * well as how it IS — see ReservationsRepository.repriceStayChange.
   *
   * `deps` lets a caller that is inside a transaction price through that transaction (see
   * stayPricer) instead of borrowing a second connection from the pool while it holds a lock.
   */
  private async priceStay(
    stay: Pick<ReservationRow, 'room_id' | 'check_in_date' | 'check_out_date'>,
    reservation: ReservationRow,
    deps: { rooms?: RoomsRepository; pricing?: PricingService } = { rooms: this.rooms, pricing: this.pricing }
  ): Promise<ReservationPricing | NotPriceable> {
    const { rooms, pricing } = deps;
    if (!rooms || !pricing) {
      throw AppError.internal('Pricing is not configured for this service');
    }
    const nights = nightsBetween(stay.check_in_date, stay.check_out_date);

    // Including a soft-deleted unit: a booking is still priced as the unit type it was made
    // for, even if the unit has since been taken off the board.
    const room = await rooms.findByIdWithDeleted(stay.room_id);
    if (!room) return { priceable: false, reason: 'Unit not found', nights };

    let plan;
    try {
      plan = await pricing.getActivePlan(room.type as UnitType);
    } catch {
      return { priceable: false, reason: `No active rate plan for a ${room.type} unit`, nights };
    }

    const price = pricing.priceStay(plan, nights);
    return buildReservationPricing({
      currency: price.currency,
      nights,
      baseAmount: price.base_amount,
      taxRateBps: plan.tax_rate_bps,
      depositPct: plan.deposit_pct,
      discount:
        reservation.discount_value != null && reservation.discount_type != null
          ? {
              type: reservation.discount_type,
              value: reservation.discount_value,
              reason: reservation.discount_reason,
              approved: reservation.discount_approved_at != null,
            }
          : null,
    });
  }

  /**
   * The stay pricer handed to the repository: every read goes through the transaction the
   * repository is holding the booking's lock in.
   */
  stayPricer(): StayPricer | undefined {
    if (!this.pricing || !this.rooms) return undefined;
    return (trx: Transaction<Database>, stay, reservation) =>
      this.priceStay(stay, reservation, {
        rooms: new RoomsRepository(trx),
        pricing: new PricingService(new PricingRepository(trx)),
      });
  }

  /**
   * The booking's MONEY axis (migration 067): what the stay costs, what has arrived,
   * what is still owed — all in integer thebe.
   *
   * Orthogonal to `status` by design. Nothing this method returns may be used to
   * decide whether the booking holds the room (invariant 7): an unpaid booking holds
   * it, and so does a part-paid one.
   *
   * The total prefers the FROZEN folio_total_amount, because rate plans have no
   * effective dating and re-pricing an old stay at today's rates would quietly
   * restate history. It falls back to live pricing only when nothing was ever frozen,
   * and says so via `total_source` so the UI can be honest about which it is showing.
   */
  async getFolio(id: string, activePropertyId?: string): Promise<ReservationFolio> {
    const reservation = await this.getReservationById(id, activePropertyId);

    let total = reservation.folio_total_amount;
    let source: ReservationFolio['total_source'] = 'FOLIO';
    let currency = reservation.folio_currency;

    if (total == null) {
      source = 'PRICED';
      const priced = await this.priceReservation(id, activePropertyId);
      // A stay whose room type has no active rate plan cannot be priced at all. Report
      // a zero total rather than throwing: the folio is also how staff SEE that a
      // booking has no price yet, and a 500 here would blank the whole drawer.
      total = 'priceable' in priced && priced.priceable === false ? 0 : priced.total_amount;
      if ('currency' in priced && priced.currency) currency = priced.currency;
    }

    const paid = (await this.repository.paidToDate([id])).get(id) ?? 0;
    const invoices = await this.repository.folioInvoices(id);

    // (Re-test 2026-10-04) A cancelled or no-show booking owes nothing — its open invoice
    // is voided (owner decision 2026-10-02 (b)) and Finance counts 0 — but the folio kept
    // reporting `total − paid` as a debt. The two now agree.
    const closed = (TERMINAL_RESERVATION_STATUSES as readonly string[]).includes(reservation.status);

    // Clamped at zero: an overpayment is not a negative debt. It IS money the guest is
    // owed back — a stay shortened after payment brought the agreed total under what was
    // paid, and the folio used to show a plain "PAID" with nothing to say a refund was
    // due. It is reported as `credit_amount`. (On a closed booking whether money paid is
    // returned is the cancellation terms' call, not arithmetic — no credit is implied.)
    const outstanding = closed ? 0 : Math.max(0, total - paid);
    const credit = closed ? 0 : Math.max(0, paid - total);

    return {
      reservation_id: id,
      currency,
      total_amount: total,
      paid_amount: paid,
      outstanding_amount: outstanding,
      credit_amount: credit,
      // A complimentary stay (agreed at P0 — e.g. a 100% discount) owes nothing and was
      // never going to be paid; calling it UNPAID sent staff looking for a missing invoice.
      // (R9 N9-1) …but a stay that reached P0 because everything paid went back (a full
      // refund lowers the agreed total, 2026-10-02) is REFUNDED, not PAID: the screen already
      // said "fully refunded" while the API still said paid.
      payment_state:
        total === 0 && source === 'FOLIO' && outstanding === 0
          ? invoices.some((i) => i.kind === 'REFUND' || i.status === 'REFUNDED') ? 'REFUNDED' : 'PAID'
          : paid <= 0
            ? // (R10 #6) Money came in and all of it went back. Bookings refunded before
              // refunds lowered the agreed total (2026-10-02) still carry their old total, so
              // the P0-total test above misses them and they read UNPAID — as if the guest had
              // never paid. `npm run db:report-unlowered-refunds` lists any that still owe on paper.
              // (Round 11, N11-2) …but only when no refund lowered the total. A deposit refunded
              // under today's rule lowers the total by the deposit; what is left is a real debt,
              // and "fully refunded" beside "P1,083 still outstanding" said two things at once.
              invoices.some((i) => i.kind === 'REFUND') &&
              !(outstanding > 0 && (await this.repository.refundLoweredTotal(id)))
                ? 'REFUNDED'
                : 'UNPAID'
            : outstanding > 0 ? 'PART_PAID' : 'PAID',
      total_source: source,
      invoices,
    };
  }

  /**
   * Record a payment taken off-system against a PENDING booking, so it reaches
   * CONFIRMED.
   *
   * Why this exists: a booking from the public site lands as a PENDING reservation
   * with NO quote, hold or payment intent behind it, and `settlePaid()` — the only
   * thing allowed to confirm a reservation — needs all three. Without this there is
   * no route from "the guest paid at reception" to a confirmed booking, and the
   * website-expiry sweep eventually cancels it. The cockpit's booking wizard cannot
   * help: it builds its own new reservation and can't adopt an existing one.
   *
   * So we assemble the same chain the wizard does (quote -> hold -> intent -> successful
   * attempt) against the booking that already exists — but ATOMICALLY: see
   * PaymentsRepository.recordDeskPayment. Nothing here bypasses the invariant;
   * settlePaid() still does the confirming.
   *
   * The amount defaults to what the booking still OWES per the folio — the frozen agreed
   * price (or, before one exists, the booking's own priced total with any approved
   * discount applied) minus what has already arrived.
   *
   * What the folio says is re-read UNDER THE BOOKING'S LOCK. This method used to read it
   * here, decide the cap, then create four rows in four transactions: two parallel
   * requests both saw "P4,500 outstanding" and both collected it. The checks below are only
   * the cheap early refusals with good messages; the authoritative ones are in the
   * repository, where they can't be raced.
   *
   * The receipt and the re-sized balance invoice are written in the same transaction as the
   * money — a payment can no longer exist without its invoice, and a part payment leaves
   * exactly one open invoice for what remains (invoices.receivable.ts).
   */
  async markPaid(
    id: string,
    dto: MarkPaidDTO,
    meta: ReservationRequestMeta,
    activePropertyId?: string,
  ): Promise<ReservationRow> {
    if (!this.rooms || !this.pricing || !this.payments) {
      throw AppError.internal('Payment recording is not configured for this service');
    }

    const reservation = await this.getReservationById(id, activePropertyId);
    // Money can arrive at any point in a live stay — including AFTER it, which is the
    // whole point of pay-later ("some clients pay after stay", owner 2026-09-07). This
    // used to demand PENDING, so the very guest the decoupling exists for could not be
    // recorded as paying: by the time they paid they were CHECKED_OUT.
    // A whitelist, so a new status must be considered rather than inheriting the right
    // to take money.
    const PAYABLE = ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'];
    if (!PAYABLE.includes(reservation.status)) {
      throw AppError.conflict(
        reservation.status === 'BLOCKED'
          ? 'This is an imported Booking.com block — claim it to a guest before taking payment.'
          : `A ${reservation.status.toLowerCase().replace('_', ' ')} booking cannot take a payment.`,
      );
    }

    const room = await this.rooms.findByIdWithDeleted(reservation.room_id);
    if (!room) throw AppError.badRequest('This booking has no unit, so it cannot be priced or paid for.');

    const priced = await this.priceReservation(id, activePropertyId);
    if (!priced.priceable) {
      throw AppError.badRequest(`This booking cannot be priced: ${priced.reason}. Set a rate plan for the unit first.`);
    }

    // Early, friendly refusal against the folio (frozen agreed price minus what has
    // arrived). Capping against `priced.total_amount` (the whole stay, recomputed at
    // TODAY's rates) let a second payment be taken for the full amount on a booking that
    // was already part-paid, and moved with the rate plan besides.
    const paid = (await this.repository.paidToDate([id])).get(id) ?? 0;
    const total = reservation.folio_total_amount ?? priced.total_amount;
    const outstanding = Math.max(0, total - paid);
    const amount = dto.amount ?? outstanding;

    if (amount <= 0) {
      throw AppError.badRequest(
        outstanding <= 0 ? 'This booking is already paid in full.' : 'Enter how much the guest paid.',
      );
    }
    if (amount > outstanding) {
      throw AppError.badRequest(
        `That is more than this booking still owes. Outstanding: ${describeThebe(outstanding)}.`,
      );
    }

    await this.payments.recordDeskPayment(
      {
        reservationId: reservation.id,
        roomId: reservation.room_id,
        stay: {
          unit_type: room.type as UnitType,
          check_in: reservation.check_in_date,
          check_out: reservation.check_out_date,
          guests: 1,
        },
        pricedTotal: priced.total_amount,
        // Omitted when the caller didn't say: the repository then takes whatever is
        // outstanding AT THE MOMENT IT HOLDS THE LOCK, not what it was a moment ago.
        amount: dto.amount,
        method: dto.method,
        reference: dto.reference ?? null,
        note: dto.note ?? null,
      },
      meta,
    );
    // After the money is safely recorded, and never able to undo it: a failed email is not a
    // failed payment.
    if (dto.email_receipt) void this.repository.emailLatestReceipt(id, meta);

    return this.getReservationById(id, activePropertyId);
  }

  /**
   * Record that a confirmed guest never arrived.
   *
   * Until this existed the booking stayed CONFIRMED for ever, and the occupancy
   * reports count nights whose status is in ('CONFIRMED','CHECKED_IN','CHECKED_OUT') —
   * so an empty unit was reported as occupied, including in occupancyByOwnedRoom,
   * which feeds owner statements. A landlord could be shown nights nobody slept.
   *
   * Cancelling instead would fix the arithmetic and lose the fact: a guest who
   * cancelled and a guest who simply did not turn up are different things to know
   * about an account, and only one of them is worth remembering next time they book.
   *
   * Marking it also releases the dates — checkAvailability excludes NO_SHOW and the
   * reservations_no_overlap constraint never covered it — so a stay abandoned halfway
   * frees its remaining nights for someone else.
   */
  /**
   * Confirm a stay with no money in hand.
   *
   * Why this exists (owner decision 2026-09-07, amending invariant 3): CONFIRMED used
   * to be reachable only through settlePaid(), so "the stay is on" and "the money
   * arrived" were the same fact. Some clients settle after the stay. Staff worked
   * around it by not booking at all — which is how a walk-in ends up with no record
   * anywhere, and how the room they are sleeping in reads as free.
   *
   * PENDING only. A booking that is already CONFIRMED or CHECKED_IN needs nothing from
   * this; a CANCELLED / CHECKED_OUT / NO_SHOW one is over, and BLOCKED belongs to the
   * Booking.com importer (claim it instead).
   *
   * Deliberately gated on reservations.update, NOT a new permission and NOT a payments
   * one. Reception already holds payments.create + payments.update (migration 064) and
   * could therefore already reach CONFIRMED by recording a P1 payment — a new gate
   * would be theatre. Migration 064's own argument applies verbatim: the audit trail is
   * the control, not the permission. `confirmed_without_payment` makes it greppable,
   * and the note says why.
   *
   * The agreed price is frozen here if it was not already, because this is the moment
   * the stay is agreed. Leaving it NULL would let a later rate change silently restate
   * what this guest owes — see migration 067.
   */
  async confirmWithoutPayment(
    id: string,
    dto: ConfirmReservationDTO,
    meta: ReservationRequestMeta,
    activePropertyId?: string
  ): Promise<ReservationRow> {
    const reservation = await this.getReservationById(id, activePropertyId);

    if (reservation.status !== 'PENDING') {
      const already = reservation.status === 'CONFIRMED' || reservation.status === 'CHECKED_IN';
      throw AppError.conflict(
        reservation.status === 'BLOCKED'
          ? 'This is an imported Booking.com block — claim it to a guest instead of confirming it.'
          : already
            ? `This booking is already ${reservation.status.toLowerCase().replace('_', ' ')}.`
            : `A ${reservation.status.toLowerCase().replace('_', ' ')} booking cannot be confirmed.`
      );
    }

    // Freeze the agreed price if nothing has yet. Best-effort: a room type with no
    // active rate plan is not a reason to refuse the confirmation — staff can still
    // vouch for a stay they have not priced, and the folio falls back to live pricing
    // and says so. Better an unpriced confirmed booking than an unrecorded guest.
    let folioTotal: number | null = reservation.folio_total_amount;
    let taxRateBps: number | undefined;
    let currency: string | undefined;
    try {
      const priced = await this.priceReservation(id, activePropertyId);
      if (priced.priceable) {
        taxRateBps = priced.tax_rate_bps;
        currency = priced.currency;
        if (folioTotal == null) folioTotal = priced.total_amount;
      }
    } catch (err) {
      logger.warn({ err, reservationId: id }, '[reservations] confirmed without a priced folio');
    }

    const updated = await this.repository.update(
      id,
      {
        status: 'CONFIRMED',
        confirmed_at: new Date(),
        confirmed_by: meta.userId,
        confirmed_without_payment: true,
        confirmation_note: dto.note ?? null,
        ...(folioTotal != null ? { folio_total_amount: folioTotal } : {}),
        ...(folioTotal != null && currency ? { folio_currency: currency } : {}),
        updated_by: meta.userId,
      },
      meta,
      undefined,
      // The stay is on and nothing is paid: that is a receivable. Raise the invoice in the
      // same transaction as the confirmation, or Finance has no idea this guest owes.
      { reconcile: true, taxRateBps }
    );
    if (!updated) throw AppError.notFound(`Reservation with id ${id} not found`);
    return updated;
  }

  /**
   * Make sure a live booking's price is agreed and its receivable is on the books.
   *
   * Called by the flows that create money OWED without any money arriving: a public website
   * booking, check-in, check-out. Without it the stay exists and the debt does not — no
   * invoice, so nothing in Finance, nothing to chase. Idempotent (a second call finds the
   * invoice already right and changes nothing), so it is safe to call from several places.
   *
   * Never throws for want of a rate plan: an unpriceable booking simply has no receivable
   * yet, which is the truth.
   */
  async ensureReceivable(id: string, meta: ReservationRequestMeta): Promise<void> {
    if (!this.pricing || !this.rooms) return;
    const priced = await this.priceReservation(id);
    await this.repository.agreePrice(
      id,
      priced.priceable
        ? { total: priced.total_amount, currency: priced.currency, taxRateBps: priced.tax_rate_bps }
        : null,
      meta,
      'ensure'
    );
  }

  async markNoShow(
    id: string,
    meta: ReservationRequestMeta,
    activePropertyId?: string,
    how: 'NO_SHOW' | 'NIGHT_CHECK' = 'NO_SHOW'
  ): Promise<ReservationRow> {
    const reservation = await this.getReservationById(id, activePropertyId);

    const today = todayInPropertyTZ();
    // (091) PENDING too: a booking nobody confirmed and nobody arrived for had no honest way to
    // end — only "cancel", which says the guest called it off. Judged again under the lock.
    const check = (r: Pick<ReservationRow, 'status' | 'check_in_date'>) => {
      if (r.status !== 'CONFIRMED' && r.status !== 'PENDING') {
        throw AppError.conflict(
          `Only a booking still waiting for its guest can be marked a no-show — this one is ${r.status.toLowerCase().replace('_', ' ')}.`,
        );
      }
      // The arrival day must have passed in the PROPERTY's timezone. Marking someone a
      // no-show on the morning they are due is a mistake, not a judgement call.
      if (new Date(r.check_in_date).toISOString().slice(0, 10) >= today) {
        throw AppError.badRequest('This guest is not due to arrive until today or later, so they cannot be a no-show yet.');
      }
    };
    check(reservation);

    const updated = await this.repository.update(
      id,
      {
        status: 'NO_SHOW',
        // Kept so the answer can be undone (StaysService.undo) — see migration 091.
        closed_from_status: reservation.status as 'PENDING' | 'CONFIRMED',
        closed_at: new Date(),
        closed_how: how,
        updated_by: meta.userId,
      },
      meta,
      undefined,
      {
        validate: (current) => {
          check(current);
          if (current.status !== reservation.status) {
            throw AppError.conflict('This booking just changed. Refresh and try again.');
          }
        },
      }
    );
    if (!updated) throw AppError.notFound(`Reservation with id ${id} not found`);
    return updated;
  }

  /** The by-id read for the screen: scope-checked like every by-id read, with display names. */
  async getReservationDetail(id: string, activePropertyId?: string): Promise<ReservationListRow> {
    await this.getReservationById(id, activePropertyId);
    const detail = await this.repository.findDetailById(id);
    if (!detail) throw AppError.notFound(`Reservation with id ${id} not found`);
    return detail;
  }

  async getReservationById(id: string, activePropertyId?: string): Promise<ReservationRow> {
    const reservation = await this.repository.findById(id);
    if (!reservation) {
      throw AppError.notFound(`Reservation with id ${id} not found`);
    }
    // Property scope: a reservation outside the caller's active property is
    // treated as "not found" so its existence doesn't leak across properties.
    // This is the single chokepoint every by-id operation flows through.
    if (activePropertyId) {
      // includeDeleted: the booking's own unit may have been soft-deleted since — that must
      // not make the booking itself disappear from every by-id read.
      const pid = await this.repository.roomPropertyId(reservation.room_id, { includeDeleted: true });
      if (pid !== activePropertyId) {
        throw AppError.notFound(`Reservation with id ${id} not found`);
      }
    }
    return reservation;
  }

  /**
   * (Calendar, 2026-10-06) The front-desk board for the active property — LH-style, one row
   * per unit and one column per night. It draws, it never decides: bookings, repair
   * windows, closed units and bare holds are read exactly as the availability rules leave
   * them, so a square that looks free is one a booking attempt will accept.
   *
   * The money corner ("incomplete payment") is display only and computed here, after the
   * fact, from the same paid-to-date the folio uses — nothing about whether a unit is
   * free looks at it (invariant 7).
   */
  /**
   * (Desk) Dates first: what is free for these nights and what each unit would cost, so a
   * receptionist can answer the caller before choosing anything. Priced exactly as a booking
   * with no discount is, one rate-plan read per unit TYPE rather than per unit.
   */
  async freeUnits(query: FreeUnitsQueryDTO, propertyId: string): Promise<FreeUnits> {
    if (query.check_in_date < todayInPropertyTZ()) {
      throw AppError.badRequest('A new booking can’t start in the past.');
    }
    const nights = nightsBetween(new Date(query.check_in_date), new Date(query.check_out_date));
    const units = await this.repository.freeUnits(propertyId, query.check_in_date, query.check_out_date);
    const totals = new Map<string, number | null>();
    let currency = 'BWP';
    for (const type of new Set(units.map((u) => u.type))) {
      const plan = await this.pricing?.getActivePlan(type as UnitType).catch((e: unknown) => {
        if (e instanceof AppError) return null; // no active rate plan — shown as "no price set"
        throw e;
      });
      if (!plan || !this.pricing) {
        totals.set(type, null);
        continue;
      }
      const price = this.pricing.priceStay(plan, nights);
      currency = price.currency;
      totals.set(
        type,
        buildReservationPricing({
          currency,
          nights,
          baseAmount: price.base_amount,
          taxRateBps: plan.tax_rate_bps,
          depositPct: plan.deposit_pct,
          discount: null,
        }).total_amount
      );
    }
    return { nights, currency, units: units.map((u) => ({ ...u, total_amount: totals.get(u.type) ?? null })) };
  }

  async getCalendar(query: CalendarQueryDTO, propertyId: string): Promise<CalendarView> {
    const today = todayInPropertyTZ();
    const from = query.from ?? today;
    const end = new Date(`${from}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + query.days);
    const to = end.toISOString().slice(0, 10);

    const [units, rows, closures] = await Promise.all([
      this.repository.calendarUnits(propertyId),
      this.repository.calendarBookings(propertyId, from, to),
      this.repository.calendarClosures(propertyId, from, to),
    ]);
    const paid = await this.repository.paidToDate(rows.map((r) => r.id));
    const refunded = await this.repository.withRefunds(rows.map((r) => r.id));

    // A stay with no agreed total yet (made before totals were frozen) is priced at today's
    // rates — exactly what its folio does — so the corner and the drawer never disagree. A
    // few at a time: each is a handful of reads, and the pool is shared with everyone else.
    const priced = new Map<string, { total: number; frozen: boolean }>();
    for (const r of rows) if (r.folio_total_amount != null) priced.set(r.id, { total: r.folio_total_amount, frozen: true });
    const unpriced = rows.filter((r) => r.folio_total_amount == null && r.status !== 'BLOCKED');
    if (this.pricing && this.rooms) {
      for (let i = 0; i < unpriced.length; i += 4) {
        await Promise.all(
          unpriced.slice(i, i + 4).map(async (r) => {
            const p = await this.priceReservation(r.id, propertyId);
            priced.set(r.id, { total: 'priceable' in p && p.priceable === false ? 0 : (p as ReservationPricing).total_amount, frozen: false });
          })
        );
      }
    }

    const bookings = rows.map(({ folio_total_amount: _frozen, ...r }) => {
      const received = paid.get(r.id) ?? 0;
      const agreed = priced.get(r.id);
      // The folio's own rule (getFolio → payment_state): settled when an agreed P0 stay
      // (complimentary, or fully refunded) or when what arrived covers the total. A
      // Booking.com block is paid through Booking.com, never at our desk.
      const settled =
        r.status === 'BLOCKED' ||
        (agreed?.frozen === true && agreed.total === 0) ||
        (agreed != null && received > 0 && received >= agreed.total);
      // (Round 11) A stay whose money all went back (agreed total lowered to P0 by the refund,
      // owner decision 2026-10-02) looked like any other paid bar; the board marks it, as the
      // folio does with payment_state REFUNDED. A complimentary P0 stay has no refund.
      const fullyRefunded = agreed?.frozen === true && agreed.total === 0 && received <= 0 && refunded.has(r.id);
      return { ...r, payment_incomplete: !settled, fully_refunded: fullyRefunded };
    });

    const closed: CalendarClosure[] = [
      // A unit taken off sale with no end date is closed for every night on screen.
      ...units
        .filter((u) => u.status === 'MAINTENANCE' || u.status === 'OUT_OF_SERVICE')
        .map((u) => ({
          room_id: u.id,
          kind: u.status as 'MAINTENANCE' | 'OUT_OF_SERVICE',
          from: null,
          to: null,
          label: u.status === 'MAINTENANCE' ? 'Closed — under maintenance' : 'Closed — out of service',
          ref_id: null,
        })),
      ...closures.repairs.map((w) => ({
        room_id: w.room_id, kind: 'REPAIR' as const, from: w.from, to: w.to, label: `Closed — ${w.title}`, ref_id: w.id,
      })),
      ...closures.holds.map((h) => ({
        room_id: h.room_id, kind: 'HOLD' as const, from: h.from, to: h.to, label: 'Held for a quote', ref_id: null,
      })),
    ];

    return {
      from,
      to,
      today,
      units: units.sort(byUnit),
      bookings,
      closures: closed,
    };
  }

  async getReservations(
    filters: ReservationFilters,
    pagination: ReservationPaginationOptions
  ): Promise<PaginatedReservationResult<ReservationListRow>> {
    return this.repository.findPaginated(filters, pagination);
  }

  async checkAvailability(roomId: string, checkIn: Date, checkOut: Date, excludeId?: string): Promise<boolean> {
    return this.repository.checkAvailability(roomId, checkIn, checkOut, excludeId);
  }

  /** The optional CRM contacts (A4) must be real, non-deleted contacts — a bad id
   *  becomes a clean 400 instead of an FK-violation 500. */
  private async assertCrmContactsExist(dto: { booking_coordinator_id?: string | null; billing_contact_id?: string | null }): Promise<void> {
    if (dto.booking_coordinator_id && !(await this.repository.contactExists(dto.booking_coordinator_id))) {
      throw AppError.badRequest('Booking coordinator must be an existing contact');
    }
    if (dto.billing_contact_id && !(await this.repository.contactExists(dto.billing_contact_id))) {
      throw AppError.badRequest('Billing contact must be an existing contact');
    }
  }

  async createReservation(
    dto: CreateReservationDTO,
    meta: ReservationRequestMeta,
    activePropertyId?: string,
    viewer?: ContactViewer
  ): Promise<ReservationRow> {
    await this.assertCrmContactsExist(dto);
    // (Audit H-2) Staff may only book guests they can see. The public page passes no viewer:
    // it picks its own guest from what was typed (R6), never from an id it was given.
    if (viewer) {
      await this.repository.assertContactsVisible(
        [dto.contact_id, dto.billing_contact_id, dto.booking_coordinator_id],
        viewer,
        GUEST_NOT_FOUND
      );
    }
    const checkIn = new Date(dto.check_in_date);
    const checkOut = new Date(dto.check_out_date);

    // Reject check-in dates before "today" in the property's timezone (Africa/Gaborone),
    // so a booking made just after midnight in Gaborone isn't judged against the server's UTC day.
    if (checkIn.toISOString().slice(0, 10) < todayInPropertyTZ()) {
      throw AppError.badRequest('Cannot create reservation with check-in date in the past');
    }

    // Property scope: the chosen unit must belong to the active property.
    if (activePropertyId) {
      const roomProperty = await this.repository.roomPropertyId(dto.room_id);
      if (roomProperty !== activePropertyId) {
        throw AppError.badRequest('That unit is not in your active property');
      }
    }

    // Check availability
    const isAvailable = await this.checkAvailability(dto.room_id, checkIn, checkOut);
    if (!isAvailable) {
      throw AppError.conflict('Room is not available for the selected dates');
    }

    const newReservation: NewReservation = {
      ...dto,
      status: 'PENDING', // commercial invariant: new reservations are always PENDING; only settlePaid() confirms
      created_by: meta.userId,
      updated_by: meta.userId,
    };
    try {
      return await this.repository.create(newReservation, meta);
    } catch (e) {
      // Race backstop: another booking took these dates between the pre-check
      // above and this insert. The DB constraint caught it — surface a clean 409.
      if (isReservationOverlapError(e)) {
        throw AppError.conflict('Room is not available for the selected dates');
      }
      throw e;
    }
  }

  async modifyReservation(
    id: string,
    dto: UpdateReservationDTO,
    meta: ReservationRequestMeta,
    activePropertyId?: string,
    isAdmin = false,
    viewer?: ContactViewer
  ): Promise<ReservationRow> {
    await this.assertCrmContactsExist(dto);
    const existing = await this.getReservationById(id, activePropertyId);
    // (Audit H-2) Only a guest who is CHANGING is checked: the drawer re-sends the whole form,
    // and a coordinator already on this booking may be booked nowhere you can see.
    if (viewer) {
      const changed = (next: string | null | undefined, now: string | null) =>
        next && next !== now ? next : null;
      await this.repository.assertContactsVisible(
        [
          changed(dto.contact_id, existing.contact_id),
          changed(dto.billing_contact_id, existing.billing_contact_id),
          changed(dto.booking_coordinator_id, existing.booking_coordinator_id),
        ],
        viewer,
        GUEST_NOT_FOUND
      );
    }

    // If the booking is being moved to a different unit, that unit must also be in
    // the active property.
    if (activePropertyId && dto.room_id) {
      const roomProperty = await this.repository.roomPropertyId(dto.room_id);
      if (roomProperty !== activePropertyId) {
        throw AppError.badRequest('That unit is not in your active property');
      }
    }

    // (Audit 2026-10-11, M-1) The Booking.com feed publishes every booking EXCEPT those that
    // came from Booking.com. Relabelling a booking as BOOKING_COM would hide its nights from
    // the channel (double-selling), and relabelling an OTA booking as ours would echo it back.
    // The drawer re-sends the source on every save, so only a CHANGE across that line is refused.
    if (
      dto.source &&
      dto.source !== existing.source &&
      (dto.source === 'BOOKING_COM' || existing.source === 'BOOKING_COM')
    ) {
      throw AppError.badRequest(
        'A booking can’t be moved to or from “Booking.com” — that label decides what the Booking.com calendar shows.'
      );
    }

    // Commercial invariant: CONFIRMED / CHECKED_IN / CHECKED_OUT are owned by the
    // system (payment via settlePaid(), and the check-in flow) — never set by a
    // direct edit. This keeps settlePaid() the sole commercial confirmer.
    if (dto.status && ['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'].includes(dto.status)) {
      throw AppError.badRequest(
        `Reservation status '${dto.status}' is set by the system (payment / check-in), not by direct edit`
      );
    }

    // NO_SHOW carries its own preconditions (confirmed, arrival day passed, never
    // checked in) — see markNoShow. Reaching it through a plain edit would skip them.
    if (dto.status === 'NO_SHOW') {
      throw AppError.badRequest('Use the no-show action on the booking to record that a guest did not arrive.');
    }

    // Status transitions enforced
    if (dto.status && existing.status === 'CANCELLED' && dto.status !== 'CANCELLED') {
      throw AppError.conflict('Cannot modify a cancelled reservation');
    }
    if (dto.status && existing.status === 'CHECKED_OUT' && dto.status !== 'CHECKED_OUT') {
      throw AppError.conflict('Cannot modify a checked out reservation');
    }
    // (Round 12, N12-2) PATCH {status:'CANCELLED'} on an in-house stay answered 200 while the
    // cancel route refused it with 409 — the guest stayed in the unit, the booking said
    // cancelled, and tonight was sold again. A status sent through the edit now obeys exactly
    // the cancel route's rule (assertStatusChange), checked again under the row lock below.
    if (dto.status) assertStatusChange(existing.status, dto.status);

    const checkIn = dto.check_in_date ? new Date(dto.check_in_date) : existing.check_in_date;
    const checkOut = dto.check_out_date ? new Date(dto.check_out_date) : existing.check_out_date;
    const roomId = dto.room_id || existing.room_id;

    if (checkIn >= checkOut) {
      throw AppError.badRequest('Check-out date must be after check-in date');
    }

    // (Round 11, N11-1) The drawer sends every field back, so "did the stay change" is a
    // question about VALUES, not about which keys were sent — re-saving a cancelled booking's
    // note must not be refused for "moving" it onto the dates it already has.
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const stayChanged =
      day(checkIn) !== day(existing.check_in_date) ||
      day(checkOut) !== day(existing.check_out_date) ||
      roomId !== existing.room_id;
    const stayRule = (status: string, fromCheckIn: Date) =>
      assertStayChangeAllowed({
        status,
        fromCheckIn: day(fromCheckIn),
        checkIn: day(checkIn),
        checkOut: day(checkOut),
        today: todayInPropertyTZ(),
        isAdmin,
      });
    if (stayChanged) stayRule(existing.status, existing.check_in_date);

    // Re-check availability if dates or room changed
    if (dto.check_in_date || dto.check_out_date || dto.room_id) {
      const isAvailable = await this.checkAvailability(roomId, checkIn, checkOut, id);
      if (!isAvailable) {
        throw AppError.conflict('Room is not available for the updated dates/room');
      }
      await this.repository.assertNoCompetingHold(roomId, checkIn, checkOut);
    }
    
    const updatePayload: UpdateReservation = {
      ...dto,
      updated_by: meta.userId,
    };
    
    // Moving an IN-HOUSE guest has to carry the occupancy row and both units' statuses
    // with it, or the cockpit contradicts itself: its in-house/departures cards join
    // rooms through OCCUPANCY (which was never updated) while the unit tiles join
    // through the reservation (which was). The repository does all of it inside the one
    // transaction the reservation update already opened.
    const movingInHouse =
      existing.status === 'CHECKED_IN' && !!dto.room_id && dto.room_id !== existing.room_id;

    // A date / unit change moves what the booking owes. The edit and that price movement are
    // ONE transaction under the booking's row lock (see ReservationsRepository.update), so
    // any number of simultaneous edits queue up and each prices from the previous one's
    // committed result — the folio and the open invoice always equal the price of the final
    // dates. If the price cannot be moved the edit is refused, not half-applied.
    const changesStay = Boolean(dto.check_in_date || dto.check_out_date || dto.room_id);

    let updated: ReservationRow | undefined;
    try {
      updated = await this.repository.update(
        id,
        updatePayload,
        meta,
        movingInHouse ? { fromRoomId: existing.room_id, toRoomId: roomId } : undefined,
        {
          // The dates checked above were merged with the row as it was before we queued for
          // the lock; merge again with what is really there, or a parallel edit of the OTHER
          // date could leave check-out on or before check-in.
          validate: (current) => {
            const inDate = dto.check_in_date ? new Date(dto.check_in_date) : current.check_in_date;
            const outDate = dto.check_out_date ? new Date(dto.check_out_date) : current.check_out_date;
            if (inDate >= outDate) {
              throw AppError.badRequest('Check-out date must be after check-in date');
            }
            // Judged again on the LOCKED row: a check-in or cancellation that committed while
            // this edit queued changes what may be moved.
            if (stayChanged) stayRule(current.status, current.check_in_date);
            if (dto.status) assertStatusChange(current.status, dto.status);
          },
          ...(changesStay ? { repriceStay: this.stayPricer() } : {}),
        }
      );
    } catch (e) {
      if (isReservationOverlapError(e)) {
        throw AppError.conflict('Room is not available for the updated dates/room');
      }
      throw e;
    }
    if (!updated) {
      throw AppError.notFound(`Failed to update reservation with id ${id}`);
    }
    return updated;
  }

  /**
   * (Review 2026-12) What checking this guest out on `day` would leave behind: nights stayed
   * past the booking, what they come to, and what is still owed. Read-only. The extra nights are
   * judged and priced by `previewMove` — the same checks and price rule as moving the leaving
   * day in the drawer — so the amount shown is the amount `chargeExtraNights` then bills.
   */
  async checkoutMoney(id: string, day: string, dueDay: string): Promise<CheckoutMoney> {
    const folio = await this.getFolio(id);
    const base: CheckoutMoney = {
      currency: folio.currency ?? 'BWP',
      outstanding: folio.outstanding_amount,
      extra_amount: null,
      outstanding_with_extra: null,
      extra_problem: null,
    };
    if (day <= dueDay) return base;
    const existing = await this.repository.findById(id);
    const propertyId = existing && (await this.repository.roomPropertyId(existing.room_id, { includeDeleted: true }));
    if (!propertyId) return { ...base, extra_problem: 'This unit no longer belongs to a property.' };
    const move = await this.previewMove(id, { check_out_date: day }, propertyId);
    if (!move.allowed || move.new_total == null || move.current_total == null) {
      return { ...base, extra_problem: move.reason ?? 'There is no active price for this unit type, so the extra nights can’t be priced.' };
    }
    return {
      ...base,
      extra_amount: move.new_total - move.current_total,
      outstanding_with_extra: Math.max(0, move.new_total - move.paid_amount),
    };
  }

  /**
   * (Review 2026-12) Bill the nights a guest stayed past their booking, by moving the leaving day
   * to the day they really left — the ordinary locked, re-priced edit, so the folio, the open
   * invoice and the revenue ledger all follow. It has to happen BEFORE the check-out is written:
   * a checked-out stay can no longer be moved (stayChangeProblem).
   */
  async chargeExtraNights(id: string, day: string, meta: ReservationRequestMeta): Promise<void> {
    await this.modifyReservation(id, { check_out_date: new Date(`${day}T00:00:00Z`) } as UpdateReservationDTO, meta);
  }

  /**
   * (Round 12, N12-1) A guest checked in BEFORE their arrival day is in the unit tonight, so the
   * booking must say so. Check-in allows arriving a day early (late-night arrivals), but the
   * booking kept tomorrow's arrival — and every "is it free" reader, the overlap constraint and
   * the public page all judge by the booking's dates, so tonight was sold again on top of the
   * guest. The arrival is moved to the day they really arrived, through the same locked edit a
   * date change uses: the extra night is priced the way any edit prices it (an unpaid pending
   * stay re-priced; anything else moved by the difference, Stage 3), and the revenue ledger
   * follows the booking after the write. If someone else holds tonight, the early check-in is
   * refused — the guest can't be put in a unit another booking is promised.
   */
  async moveArrivalForEarlyCheckIn(id: string, arrivalDay: string, meta: ReservationRequestMeta): Promise<void> {
    const existing = await this.repository.findById(id);
    if (!existing) throw AppError.notFound(`Reservation with id ${id} not found`);
    if (existing.check_in_date.toISOString().slice(0, 10) <= arrivalDay) return;

    const from = new Date(`${arrivalDay}T00:00:00Z`);
    const busy = AppError.conflict(
      'Another booking holds this unit before this guest’s arrival day, so they can’t check in early. Move one of the bookings first.'
    );
    if (await this.repository.whatBlocks(existing.room_id, from, existing.check_out_date, id)) throw busy;
    await this.repository.assertNoCompetingHold(existing.room_id, from, existing.check_out_date);
    try {
      await this.repository.update(
        id,
        { check_in_date: from, updated_by: meta.userId },
        meta,
        undefined,
        {
          validate: (current) => {
            if (current.status !== 'PENDING' && current.status !== 'CONFIRMED') {
              throw AppError.conflict('This booking changed while checking in. Refresh and try again.');
            }
          },
          repriceStay: this.stayPricer(),
        }
      );
    } catch (e) {
      if (isReservationOverlapError(e)) throw busy;
      throw e;
    }
  }

  /**
   * (Calendar drag, 2026-10-06) What dragging a booking to new dates or another unit would do —
   * READ-ONLY, for the confirm box. It runs the same checks as an edit (the unit in this
   * property, dates in order, the unit free of bookings, closures and holds) and prices the
   * change the way the edit will: an unpaid PENDING booking at today's price for the new stay,
   * any other live booking moved by the DIFFERENCE between the old and new stay at today's
   * rates (Stage 3), so negotiated rates and refunds survive. The edit itself re-checks and
   * re-prices under the booking's lock; this only says what to expect.
   *
   * What the board lets staff drag: pending, confirmed and in-house stays. A checked-in guest
   * has arrived, so only the unit and the leaving day can change. Booking.com blocks belong
   * to Booking.com; checked-out and cancelled stays are history.
   */
  async previewMove(id: string, q: MovePreviewQueryDTO, activePropertyId: string, isAdmin = false): Promise<MovePreview> {
    const existing = await this.getReservationById(id, activePropertyId);
    const day = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));
    const roomId = q.room_id ?? existing.room_id;
    const checkIn = q.check_in_date ?? day(existing.check_in_date);
    const checkOut = q.check_out_date ?? day(existing.check_out_date);
    const base = {
      room_id: roomId,
      check_in_date: checkIn,
      check_out_date: checkOut,
      currency: existing.folio_currency ?? 'BWP',
      opens_cleaning_task: existing.status === 'CHECKED_IN' && roomId !== existing.room_id,
    };
    const refuse = (reason: string): MovePreview => ({
      ...base, paid_amount: 0, allowed: false, reason, current_total: existing.folio_total_amount, new_total: null,
      total_source: existing.folio_total_amount != null ? 'FOLIO' : 'PRICED',
    });

    // (Round 11) The same rule the edit enforces — see reservations.moveRules.ts.
    const problem = stayChangeProblem({
      status: existing.status,
      fromCheckIn: day(existing.check_in_date),
      checkIn,
      checkOut,
      today: todayInPropertyTZ(),
      isAdmin,
    });
    if (problem) return refuse(problem.message);
    if (roomId !== existing.room_id && (await this.repository.roomPropertyId(roomId)) !== activePropertyId) {
      return refuse('That unit is not in this property.');
    }
    const ci = new Date(`${checkIn}T00:00:00Z`);
    const co = new Date(`${checkOut}T00:00:00Z`);
    const blocker = await this.repository.whatBlocks(roomId, ci, co, id);
    if (blocker) {
      return refuse(
        blocker === 'BOOKING'
          ? 'That unit isn’t free for those nights — another booking is in the way.'
          : blocker === 'REPAIR'
            ? 'That unit isn’t free for those nights — a repair is booked on it.'
            : blocker === 'OVERSTAY'
              ? 'That unit isn’t free tonight — the last guest is past their leaving day and hasn’t checked out yet.'
            : 'That unit isn’t free for those nights — it is closed (maintenance or out of service).'
      );
    }
    try {
      await this.repository.assertNoCompetingHold(roomId, ci, co);
    } catch (e) {
      if (e instanceof AppError) return refuse(e.message);
      throw e;
    }

    const after = { ...existing, room_id: roomId, check_in_date: ci, check_out_date: co };
    const [was, now] = await Promise.all([this.priceStay(existing, existing), this.priceStay(after, after)]);
    const priceable = !('priceable' in was && was.priceable === false) && !('priceable' in now && now.priceable === false);
    const nowTotal = priceable ? (now as ReservationPricing).total_amount : null;
    const paid = (await this.repository.paidToDate([id])).get(id) ?? 0;

    if (existing.folio_total_amount == null) {
      // Nothing agreed: the folio shows today's price for whatever the stay is, so does this.
      return { ...base, paid_amount: paid, allowed: true, reason: null, current_total: priceable ? (was as ReservationPricing).total_amount : null, new_total: nowTotal, total_source: 'PRICED' };
    }
    let newTotal: number | null;
    if (!priceable) newTotal = existing.folio_total_amount; // the edit leaves an unpriceable stay's total alone
    else if (existing.status === 'PENDING' && paid === 0 && !existing.price_set_by_hand) {
      newTotal = (nowTotal ?? 0) + (await this.repository.chargesTotal(id));
    }
    else newTotal = existing.folio_total_amount + ((now as ReservationPricing).total_amount - (was as ReservationPricing).total_amount);
    if (newTotal != null && newTotal < 0) {
      return refuse('This move would take the agreed price below zero because of earlier refunds. Ask the owner to review the refunds first.');
    }
    return { ...base, paid_amount: paid, allowed: true, reason: null, current_total: existing.folio_total_amount, new_total: newTotal, total_source: 'FOLIO' };
  }

  /**
   * Apply (request) a discount on a PENDING booking. If the actor can approve
   * (Tameem/admin), it's signed off immediately; otherwise it waits for approval.
   *
   * (Round 4) The "is it still PENDING?" check, the discount, its audit row and the re-priced
   * invoice are one transaction under the booking's row lock. Parallel requests used to read
   * the same row, write over each other and re-price from whichever read came last; now they
   * queue, each is applied and audited in turn, and the folio and open invoice always match
   * the discount that ends up on the booking.
   */
  async setDiscount(id: string, dto: SetDiscountDTO, meta: ReservationRequestMeta, mayApprove: boolean, activePropertyId?: string): Promise<ReservationRow> {
    const booking = await this.getReservationById(id, activePropertyId);
    const canApprove = mayApprove || (await this.withinDiscountLimit(booking, dto));
    const updated = await this.repository.update(
      id,
      {
        discount_type: dto.discount_type,
        discount_value: dto.discount_value,
        discount_reason: dto.discount_reason ?? null,
        discount_requested_by: meta.userId,
        discount_approved_by: canApprove ? meta.userId : null,
        discount_approved_at: canApprove ? new Date() : null,
        updated_by: meta.userId,
      },
      meta,
      undefined,
      {
        validate: (current) => {
          if (current.status !== 'PENDING') {
            throw AppError.conflict('A discount can only be applied to a pending booking (before payment confirms it)');
          }
          if (current.price_set_by_hand) throw AppError.conflict(HAND_PRICED);
        },
        refreeze: this.stayPricer(),
      }
    );
    if (!updated) throw AppError.notFound(`Reservation ${id} not found`);
    return updated;
  }

  /**
   * (091) The owner's setting: up to this % off, whoever may ask for a discount may simply give
   * it. Not set → every discount waits for a manager, as before. An amount off is judged as a
   * share of the full price, so P500 off can't slip past a 10% limit.
   */
  private async withinDiscountLimit(booking: ReservationRow, dto: SetDiscountDTO): Promise<boolean> {
    const limit = await this.repository.discountLimitPct();
    if (!limit) return false;
    if (dto.discount_type === 'PERCENT') return dto.discount_value <= limit;
    const full = await this.priceStay(booking, {
      ...booking, discount_type: null, discount_value: null, discount_approved_at: null,
    });
    if ('priceable' in full && full.priceable === false) return false;
    return dto.discount_value * 100 <= limit * (full as ReservationPricing).total_amount;
  }

  /** Manager sign-off on a pending discount. */
  async approveDiscount(id: string, meta: ReservationRequestMeta, activePropertyId?: string): Promise<ReservationRow> {
    const existing = await this.getReservationById(id, activePropertyId);
    if (existing.discount_value == null) throw AppError.notFound('There is no discount to approve on this booking');
    if (existing.discount_approved_at) throw AppError.conflict('This discount has already been approved');
    const updated = await this.repository.update(
      id,
      {
        discount_approved_by: meta.userId,
        discount_approved_at: new Date(),
        updated_by: meta.userId,
      },
      meta,
      undefined,
      {
        // Re-checked under the lock: of two simultaneous approvals exactly one wins.
        validate: (current) => {
          if (current.discount_value == null) throw AppError.notFound('There is no discount to approve on this booking');
          if (current.discount_approved_at) throw AppError.conflict('This discount has already been approved');
          if (current.price_set_by_hand) throw AppError.conflict(HAND_PRICED);
        },
        refreeze: this.stayPricer(),
      }
    );
    if (!updated) throw AppError.notFound(`Reservation ${id} not found`);
    return updated;
  }

  async removeDiscount(id: string, meta: ReservationRequestMeta, activePropertyId?: string): Promise<ReservationRow> {
    await this.getReservationById(id, activePropertyId);
    const updated = await this.repository.update(
      id,
      {
        discount_type: null,
        discount_value: null,
        discount_reason: null,
        discount_requested_by: null,
        discount_approved_by: null,
        discount_approved_at: null,
        updated_by: meta.userId,
      },
      meta,
      undefined,
      { refreeze: this.stayPricer() }
    );
    if (!updated) throw AppError.notFound(`Reservation ${id} not found`);
    return updated;
  }

  /**
   * Tier 1 of the OTA contact-info plan: attach a REAL guest contact to an imported
   * Booking.com block and promote it into the normal reservation lifecycle
   * (arrivals rail, check-in, invoicing, CRM).
   *
   * This is the SECOND sanctioned writer of CONFIRMED — the first is settlePaid().
   * The commercial invariant ("confirmed only once the money is settled") holds:
   * an OTA booking's payment is already guaranteed on the OTA's side, so there is
   * nothing for LSP to collect before confirming. Source stays BOOKING_COM, so the
   * export feed keeps excluding it (no feedback loop), and the importer treats it
   * as claimed from here on: the feed may still move its dates, but status,
   * contact, and notes are staff-owned.
   */
  async claimOtaBooking(
    id: string,
    dto: ClaimOtaBookingDTO,
    meta: ReservationRequestMeta,
    activePropertyId?: string,
    viewer?: ContactViewer,
  ): Promise<ReservationRow> {
    const existing = await this.getReservationById(id, activePropertyId);

    if (existing.source !== 'BOOKING_COM' || existing.status !== 'BLOCKED') {
      throw AppError.conflict('Only an unclaimed Booking.com block can be claimed');
    }
    if (!(await this.repository.contactExists(dto.contact_id))) {
      throw AppError.badRequest('Contact not found');
    }
    if (viewer) await this.repository.assertContactsVisible([dto.contact_id], viewer, 'Contact not found');

    const updated = await this.repository.update(
      id,
      { contact_id: dto.contact_id, status: 'CONFIRMED', updated_by: meta.userId },
      meta,
    );
    if (!updated) throw AppError.notFound(`Failed to claim reservation with id ${id}`);
    return updated;
  }

  async cancelReservation(id: string, meta: ReservationRequestMeta, activePropertyId?: string): Promise<ReservationRow> {
    const existing = await this.getReservationById(id, activePropertyId);

    assertStatusChange(existing.status, 'CANCELLED');

    const updated = await this.repository.update(
      id,
      { status: 'CANCELLED', updated_by: meta.userId },
      meta,
      undefined,
      // (Round 12) Re-judged on the locked row: a check-in that landed while this queued wins.
      { validate: (current) => assertStatusChange(current.status, 'CANCELLED') }
    );

    if (!updated) {
      throw AppError.notFound(`Failed to cancel reservation with id ${id}`);
    }
    return updated;
  }

  /**
   * Permanently remove a cancelled booking from the lists (soft-delete: the row is
   * retained for audit, but hidden everywhere). Restricted to CANCELLED so a live
   * booking — one still holding a unit or already checked in — can never be erased;
   * cancel it first (which frees the unit), then remove it.
   */
  async removeReservation(id: string, meta: ReservationRequestMeta, activePropertyId?: string): Promise<void> {
    const existing = await this.getReservationById(id, activePropertyId);

    if (existing.status !== 'CANCELLED') {
      throw AppError.conflict(
        'Only a cancelled reservation can be removed. Cancel it first to free the unit, then remove it from the list.',
      );
    }

    const ok = await this.repository.softDelete(id, meta);
    if (!ok) {
      throw AppError.notFound(`Failed to remove reservation with id ${id}`);
    }
  }
}

/**
 * Units grouped by type, then in the order staff read them on the doors: B1, B2 … B10,
 * not B1, B10, B2 (a plain string sort).
 */
const TYPE_ORDER = ['STANDARD', 'DELUXE', 'SUITE', 'CONFERENCE', 'CUSTOM'];
function byUnit(a: { type: string; code: string }, b: { type: string; code: string }): number {
  const t = TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type);
  return t !== 0 ? t : a.code.localeCompare(b.code, 'en', { numeric: true, sensitivity: 'base' });
}
