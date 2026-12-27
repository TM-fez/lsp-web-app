import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ReservationsService, isReservationOverlapError } from '../../../src/modules/reservations/reservations.service';
import { ReservationsRepository } from '../../../src/modules/reservations/reservations.repository';

describe('ReservationsService', () => {
  let service: ReservationsService;
  let repository: vi.Mocked<ReservationsRepository>;

  beforeEach(() => {
    repository = {
      findById: vi.fn(),
      findPaginated: vi.fn(),
      checkAvailability: vi.fn(),
      assertNoCompetingHold: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      contactExists: vi.fn(),
      // The folio reads (migration 067). markPaid now caps against what is actually
      // OUTSTANDING rather than the whole stay, so it goes through these.
      paidToDate: vi.fn().mockResolvedValue(new Map()),
      folioInvoices: vi.fn().mockResolvedValue([]),
    } as unknown as vi.Mocked<ReservationsRepository>;

    service = new ReservationsService(repository);
  });

  describe('createReservation', () => {
    it('should throw if check-in date is in the past', async () => {
      const pastDate = new Date();
      pastDate.setDate(pastDate.getDate() - 1);
      const dto = { 
        contact_id: 'c1', room_id: 'r1', 
        check_in_date: pastDate, 
        check_out_date: new Date() 
      };
      
      await expect(service.createReservation(dto as any, {} as any))
        .rejects.toThrow('Cannot create reservation with check-in date in the past');
    });

    it('should throw if room is not available', async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const nextWeek = new Date();
      nextWeek.setDate(nextWeek.getDate() + 7);
      
      repository.checkAvailability.mockResolvedValue(false);

      const dto = { 
        contact_id: 'c1', room_id: 'r1', 
        check_in_date: tomorrow, 
        check_out_date: nextWeek 
      };

      await expect(service.createReservation(dto as any, {} as any))
        .rejects.toThrow('Room is not available for the selected dates');
    });

    it('should create if validations pass', async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const nextWeek = new Date();
      nextWeek.setDate(nextWeek.getDate() + 7);
      
      repository.checkAvailability.mockResolvedValue(true);
      repository.create.mockResolvedValue({ id: 'res1' } as any);

      const dto = { 
        contact_id: 'c1', room_id: 'r1', 
        check_in_date: tomorrow, 
        check_out_date: nextWeek 
      };

      const meta = { userId: 'u1', ip: '127.0.0.1', requestId: 'req1' };
      const res = await service.createReservation(dto as any, meta);
      
      expect(res.id).toBe('res1');
      expect(repository.create).toHaveBeenCalled();
    });

    it('forces new reservations to PENDING even when a client supplies CONFIRMED', async () => {
      const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
      const nextWeek = new Date(); nextWeek.setDate(nextWeek.getDate() + 7);
      repository.checkAvailability.mockResolvedValue(true);
      repository.create.mockResolvedValue({ id: 'res1', status: 'PENDING' } as any);

      const dto = { contact_id: 'c1', room_id: 'r1', check_in_date: tomorrow, check_out_date: nextWeek, status: 'CONFIRMED' };
      await service.createReservation(dto as any, { userId: 'u1' } as any);

      const passed = (repository.create as any).mock.calls[0][0];
      expect(passed.status).toBe('PENDING'); // only settlePaid() may confirm
    });

    it('rejects a bogus CRM contact with a clean 400 (coordinator + billing checked)', async () => {
      const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
      const nextWeek = new Date(); nextWeek.setDate(nextWeek.getDate() + 7);
      repository.contactExists.mockResolvedValue(false);

      const base = { contact_id: 'c1', room_id: 'r1', check_in_date: tomorrow, check_out_date: nextWeek };
      await expect(
        service.createReservation({ ...base, booking_coordinator_id: 'ghost' } as any, { userId: 'u1' } as any),
      ).rejects.toThrow('Booking coordinator must be an existing contact');
      await expect(
        service.createReservation({ ...base, billing_contact_id: 'ghost' } as any, { userId: 'u1' } as any),
      ).rejects.toThrow('Billing contact must be an existing contact');
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('accepts valid CRM contacts and passes them through to the insert', async () => {
      const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
      const nextWeek = new Date(); nextWeek.setDate(nextWeek.getDate() + 7);
      repository.contactExists.mockResolvedValue(true);
      repository.checkAvailability.mockResolvedValue(true);
      repository.create.mockResolvedValue({ id: 'res1' } as any);

      const dto = {
        contact_id: 'c1', room_id: 'r1', check_in_date: tomorrow, check_out_date: nextWeek,
        booking_coordinator_id: 'coord1', billing_contact_id: 'bill1',
      };
      await service.createReservation(dto as any, { userId: 'u1' } as any);

      const passed = (repository.create as any).mock.calls[0][0];
      expect(passed.booking_coordinator_id).toBe('coord1');
      expect(passed.billing_contact_id).toBe('bill1');
    });

    it('translates the DB overlap constraint (a race) into a 409 conflict', async () => {
      const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
      const nextWeek = new Date(); nextWeek.setDate(nextWeek.getDate() + 7);
      repository.checkAvailability.mockResolvedValue(true); // passes the pre-check…
      // …but another booking raced in; the DB exclusion constraint rejects the insert.
      repository.create.mockRejectedValue({ code: '23P01', constraint: 'reservations_no_overlap' });
      const dto = { contact_id: 'c1', room_id: 'r1', check_in_date: tomorrow, check_out_date: nextWeek };
      await expect(service.createReservation(dto as any, { userId: 'u1' } as any))
        .rejects.toThrow('Room is not available for the selected dates');
    });
  });

  describe('modifyReservation — commercial invariant', () => {
    it('rejects a direct edit to CONFIRMED (only settlePaid may confirm)', async () => {
      repository.findById.mockResolvedValue({ id: 'res1', status: 'PENDING' } as any);
      await expect(
        service.modifyReservation('res1', { status: 'CONFIRMED' } as any, { userId: 'u1' } as any),
      ).rejects.toThrow(/set by the system/i);
    });

    it('rejects a direct edit to CHECKED_IN', async () => {
      repository.findById.mockResolvedValue({ id: 'res1', status: 'CONFIRMED' } as any);
      await expect(
        service.modifyReservation('res1', { status: 'CHECKED_IN' } as any, { userId: 'u1' } as any),
      ).rejects.toThrow(/set by the system/i);
    });
  });

  describe('claimOtaBooking — Tier 1 OTA contact capture', () => {
    const block = { id: 'res-b', status: 'BLOCKED', source: 'BOOKING_COM' };

    it('attaches the contact and promotes the block to CONFIRMED', async () => {
      repository.findById.mockResolvedValue(block as any);
      repository.contactExists.mockResolvedValue(true);
      repository.update.mockResolvedValue({ ...block, status: 'CONFIRMED', contact_id: 'c9' } as any);

      const res = await service.claimOtaBooking('res-b', { contact_id: 'c9' }, { userId: 'u1' } as any);

      expect(res.status).toBe('CONFIRMED');
      expect(repository.update).toHaveBeenCalledWith(
        'res-b',
        expect.objectContaining({ contact_id: 'c9', status: 'CONFIRMED' }),
        expect.anything(),
      );
    });

    it('refuses anything that is not an unclaimed Booking.com block', async () => {
      repository.findById.mockResolvedValue({ ...block, status: 'CONFIRMED' } as any);
      await expect(
        service.claimOtaBooking('res-b', { contact_id: 'c9' }, { userId: 'u1' } as any),
      ).rejects.toThrow('Only an unclaimed Booking.com block can be claimed');

      repository.findById.mockResolvedValue({ ...block, source: 'DIRECT' } as any);
      await expect(
        service.claimOtaBooking('res-b', { contact_id: 'c9' }, { userId: 'u1' } as any),
      ).rejects.toThrow('Only an unclaimed Booking.com block can be claimed');
    });

    it('refuses a contact that does not exist', async () => {
      repository.findById.mockResolvedValue(block as any);
      repository.contactExists.mockResolvedValue(false);
      await expect(
        service.claimOtaBooking('res-b', { contact_id: 'ghost' }, { userId: 'u1' } as any),
      ).rejects.toThrow('Contact not found');
      expect(repository.update).not.toHaveBeenCalled();
    });
  });

  describe('markPaid', () => {
    const pending = {
      id: 'res-w',
      status: 'PENDING',
      source: 'WEBSITE',
      room_id: 'room-1',
      check_in_date: new Date('2026-09-01'),
      check_out_date: new Date('2026-09-03'),
      discount_type: null,
      discount_value: null,
      discount_reason: null,
      discount_approved_at: null,
    };

    // The priced stay the service should charge: 2 nights, 10% discount applied,
    // 12% tax on the discounted subtotal. total_amount is what must be paid.
    const priced = {
      priceable: true as const,
      currency: 'BWP',
      nights: 2,
      base_amount: 100_000,
      discount: { type: 'PERCENT' as const, value: 10, reason: null, approved: true, amount: 10_000 },
      subtotal: 90_000,
      tax_rate_bps: 1200,
      tax_amount: 10_800,
      total_amount: 100_800,
      deposit_pct: 0,
      deposit_amount: 0,
    };

    let rooms: any, pricing: any, payments: any, paid: ReservationsService;

    beforeEach(() => {
      rooms = { findByIdWithDeleted: vi.fn().mockResolvedValue({ id: 'room-1', type: 'STANDARD' }) };
      pricing = { getActivePlan: vi.fn(), priceStay: vi.fn() };
      // The whole money chain (quote → hold → intent → settle → receipt → open invoice) is
      // ONE transaction inside PaymentsRepository.recordDeskPayment; its atomicity and
      // locking are proven against a real database in tests/integration/modules/
      // stage1-money.test.ts. The service's job is the cheap early refusals and the hand-off.
      payments = { recordDeskPayment: vi.fn().mockResolvedValue({ id: 'pi1', status: 'PAID' }) };
      paid = new ReservationsService(repository, rooms, pricing, payments);
      // priceReservation is exercised by its own tests; stub it so these focus on the chain.
      vi.spyOn(paid, 'priceReservation').mockResolvedValue(priced as any);
      repository.findById.mockResolvedValue(pending as any);
    });

    it('hands the payment to the atomic recorder with the booking, stay and method', async () => {
      await paid.markPaid('res-w', { method: 'CASH' } as any, { userId: 'u1' } as any);

      expect(payments.recordDeskPayment).toHaveBeenCalledTimes(1);
      expect(payments.recordDeskPayment).toHaveBeenCalledWith(
        expect.objectContaining({
          reservationId: 'res-w',
          roomId: 'room-1',
          method: 'CASH',
          stay: expect.objectContaining({ unit_type: 'STANDARD', check_in: pending.check_in_date }),
        }),
        expect.anything(),
      );
    });

    it('prices the folio at the discounted total, not the pre-discount price', async () => {
      await paid.markPaid('res-w', { method: 'EFT', reference: 'FNB-123' } as any, { userId: 'u1' } as any);

      expect(payments.recordDeskPayment).toHaveBeenCalledWith(
        expect.objectContaining({ pricedTotal: 100_800, reference: 'FNB-123' }),
        expect.anything(),
      );
    });

    // With no amount given the recorder takes whatever is outstanding WHEN IT HOLDS THE
    // LOCK — a figure computed here a moment earlier may already be stale.
    it('leaves the amount open when none is given, so the recorder takes the live balance', async () => {
      await paid.markPaid('res-w', { method: 'CASH' } as any, { userId: 'u1' } as any);
      expect(payments.recordDeskPayment.mock.calls[0][0].amount).toBeUndefined();
    });

    it('passes an explicit part payment through', async () => {
      await paid.markPaid('res-w', { method: 'CASH', amount: 50_000 } as any, { userId: 'u1' } as any);
      expect(payments.recordDeskPayment).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 50_000 }),
        expect.anything(),
      );
    });

    it('refuses to take more than the booking still owes', async () => {
      await expect(
        paid.markPaid('res-w', { method: 'CASH', amount: 999_999 } as any, { userId: 'u1' } as any),
      ).rejects.toThrow('more than this booking still owes');
      expect(payments.recordDeskPayment).not.toHaveBeenCalled();
    });

    // The refusal quotes the figure in pula, not a bare number the user must decode.
    it('says how much is outstanding when it refuses an overpayment', async () => {
      await expect(
        paid.markPaid('res-w', { method: 'CASH', amount: 999_999 } as any, { userId: 'u1' } as any),
      ).rejects.toThrow('Outstanding: P1,008.00');
    });

    // Owner decision 2026-09-07: money can arrive at any point in a LIVE stay,
    // including after it. This test used to assert that only a PENDING booking could
    // pay — which excluded the very guest pay-later exists for, since by the time they
    // settle they are CHECKED_OUT.
    it.each(['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'])(
      'accepts payment on a %s booking that still owes money',
      async (status) => {
        repository.findById.mockResolvedValue({ ...pending, status } as any);
        await paid.markPaid('res-w', { method: 'CASH' } as any, { userId: 'u1' } as any);
        expect(payments.recordDeskPayment).toHaveBeenCalled();
      },
    );

    it.each([
      ['CANCELLED', 'cancelled booking cannot take a payment'],
      ['NO_SHOW', 'no show booking cannot take a payment'],
    ])('refuses payment on a %s booking', async (status, message) => {
      repository.findById.mockResolvedValue({ ...pending, status } as any);
      await expect(
        paid.markPaid('res-w', { method: 'CASH' } as any, { userId: 'u1' } as any),
      ).rejects.toThrow(message);
      expect(payments.recordDeskPayment).not.toHaveBeenCalled();
    });

    it('sends a BLOCKED Booking.com row to the claim flow instead of taking money', async () => {
      repository.findById.mockResolvedValue({ ...pending, status: 'BLOCKED' } as any);
      await expect(
        paid.markPaid('res-w', { method: 'CASH' } as any, { userId: 'u1' } as any),
      ).rejects.toThrow('claim it to a guest');
      expect(payments.recordDeskPayment).not.toHaveBeenCalled();
    });

    it('refuses a second payment once nothing is outstanding', async () => {
      // P1,008.00 already received against a P1,008.00 stay.
      (repository.paidToDate as any).mockResolvedValue(new Map([['res-w', 100_800]]));
      await expect(
        paid.markPaid('res-w', { method: 'CASH' } as any, { userId: 'u1' } as any),
      ).rejects.toThrow('already paid in full');
      expect(payments.recordDeskPayment).not.toHaveBeenCalled();
    });

    // The outstanding figure is the FOLIO's: the frozen agreed price minus what arrived —
    // never `priced.total_amount − amount`, which re-priced the stay at today's rates and
    // stacked a stale balance invoice on every part payment.
    it('measures the cap against the frozen folio total, not today’s price', async () => {
      repository.findById.mockResolvedValue({ ...pending, folio_total_amount: 80_000 } as any);
      (repository.paidToDate as any).mockResolvedValue(new Map([['res-w', 50_000]]));
      // 80_000 agreed − 50_000 received = 30_000 owed; today's price (100_800) is irrelevant.
      await expect(
        paid.markPaid('res-w', { method: 'CASH', amount: 40_000 } as any, { userId: 'u1' } as any),
      ).rejects.toThrow('Outstanding: P300.00');
      await paid.markPaid('res-w', { method: 'CASH', amount: 30_000 } as any, { userId: 'u1' } as any);
      expect(payments.recordDeskPayment).toHaveBeenCalledTimes(1);
    });

    it('refuses when the stay cannot be priced', async () => {
      vi.spyOn(paid, 'priceReservation').mockResolvedValue({
        priceable: false,
        reason: 'No active rate plan for a STANDARD unit',
        nights: 2,
      } as any);
      await expect(
        paid.markPaid('res-w', { method: 'CASH' } as any, { userId: 'u1' } as any),
      ).rejects.toThrow('cannot be priced');
      expect(payments.recordDeskPayment).not.toHaveBeenCalled();
    });

    it('fails loudly rather than half-charging when the money loop is not wired', async () => {
      const bare = new ReservationsService(repository);
      await expect(
        bare.markPaid('res-w', { method: 'CASH' } as any, { userId: 'u1' } as any),
      ).rejects.toThrow('Payment recording is not configured');
    });

    // The recorder's own refusal (it saw the booking change under the lock) reaches the
    // caller untouched rather than being swallowed into a half-success.
    it('propagates the recorder’s refusal', async () => {
      payments.recordDeskPayment.mockRejectedValue(new Error('That is more than this booking still owes.'));
      await expect(
        paid.markPaid('res-w', { method: 'CASH' } as any, { userId: 'u1' } as any),
      ).rejects.toThrow('more than this booking still owes');
    });
  });

  describe('confirmWithoutPayment', () => {
    const pendingBooking = {
      id: 'res-p', status: 'PENDING', source: 'DIRECT', room_id: 'room-1',
      check_in_date: new Date('2026-09-01'), check_out_date: new Date('2026-09-03'),
      folio_total_amount: null,
    };
    const priced = {
      priceable: true as const, currency: 'BWP', nights: 2, base_amount: 100_000, discount: null,
      subtotal: 100_000, tax_rate_bps: 0, tax_amount: 0, total_amount: 100_000, deposit_pct: 0, deposit_amount: 0,
    };

    it('freezes the price and reconciles the receivable in the same transaction as the confirmation', async () => {
      const svc = new ReservationsService(repository, { findById: vi.fn() } as any, {} as any);
      vi.spyOn(svc, 'priceReservation').mockResolvedValue(priced as any);
      repository.findById.mockResolvedValue(pendingBooking as any);
      repository.update.mockResolvedValue({ ...pendingBooking, status: 'CONFIRMED' } as any);

      await svc.confirmWithoutPayment('res-p', { note: 'pays on departure' } as any, { userId: 'u1' } as any);

      // 4th arg undefined = no room move; 5th asks the repository to reconcile, so the
      // invoice appears (or fails) together with the status change.
      expect(repository.update).toHaveBeenCalledWith(
        'res-p',
        expect.objectContaining({
          status: 'CONFIRMED',
          confirmed_without_payment: true,
          folio_total_amount: 100_000,
        }),
        expect.anything(),
        undefined,
        expect.objectContaining({ reconcile: true }),
      );
    });

    it('still confirms a stay that cannot be priced (no frozen total, nothing to invoice yet)', async () => {
      const svc = new ReservationsService(repository, { findById: vi.fn() } as any, {} as any);
      vi.spyOn(svc, 'priceReservation').mockResolvedValue({ priceable: false, reason: 'no plan', nights: 2 } as any);
      repository.findById.mockResolvedValue(pendingBooking as any);
      repository.update.mockResolvedValue({ ...pendingBooking, status: 'CONFIRMED' } as any);

      await svc.confirmWithoutPayment('res-p', {} as any, { userId: 'u1' } as any);

      const payload = repository.update.mock.calls[0]![1] as Record<string, unknown>;
      expect(payload).not.toHaveProperty('folio_total_amount');
      expect(payload.status).toBe('CONFIRMED');
    });
  });

  describe('ensureReceivable / refreeze', () => {
    const live = {
      id: 'res-e', status: 'PENDING', source: 'WEBSITE', room_id: 'room-1',
      check_in_date: new Date('2026-09-01'), check_out_date: new Date('2026-09-03'),
      folio_total_amount: null,
    };
    const priced = {
      priceable: true as const, currency: 'BWP', nights: 2, base_amount: 100_000, discount: null,
      subtotal: 100_000, tax_rate_bps: 1200, tax_amount: 12_000, total_amount: 112_000, deposit_pct: 0, deposit_amount: 0,
    };
    let agreePrice: ReturnType<typeof vi.fn>;
    let svc: ReservationsService;

    beforeEach(() => {
      agreePrice = vi.fn().mockResolvedValue(undefined);
      (repository as any).agreePrice = agreePrice;
      svc = new ReservationsService(repository, { findById: vi.fn() } as any, {} as any);
      vi.spyOn(svc, 'priceReservation').mockResolvedValue(priced as any);
      repository.findById.mockResolvedValue(live as any);
    });

    it('agrees the price and asks for the receivable to be reconciled', async () => {
      await svc.ensureReceivable('res-e', { userId: 'u1' } as any);
      expect(agreePrice).toHaveBeenCalledWith(
        'res-e',
        { total: 112_000, currency: 'BWP', taxRateBps: 1200 },
        expect.anything(),
        'ensure',
      );
    });

    it('still reconciles (with no price) when the stay cannot be priced, rather than throwing', async () => {
      vi.spyOn(svc, 'priceReservation').mockResolvedValue({ priceable: false, reason: 'no plan', nights: 2 } as any);
      await svc.ensureReceivable('res-e', { userId: 'u1' } as any);
      expect(agreePrice).toHaveBeenCalledWith('res-e', null, expect.anything(), 'ensure');
    });

    // (Round 4) The price follows a date edit INSIDE the edit's own transaction: the service no
    // longer re-prices afterwards. It hands the repository the stay pricer, and the repository
    // (real SQL — see tests/integration/modules/concurrent-edits.test.ts) does the rest.
    it('hands the repository a stay pricer when the dates change, so the edit and its re-price are one transaction', async () => {
      repository.findById.mockResolvedValue({ ...live, folio_total_amount: 100_000 } as any);
      repository.checkAvailability.mockResolvedValue(true);
      repository.update.mockResolvedValue({ ...live, folio_total_amount: 100_000 } as any);
      const svc2 = new ReservationsService(repository, { findByIdWithDeleted: vi.fn() } as any, {} as any);

      await svc2.modifyReservation('res-e', { check_out_date: new Date('2026-09-04') } as any, { userId: 'u1' } as any);

      const opts = repository.update.mock.calls[0]![4] as Record<string, unknown>;
      expect(typeof opts.repriceStay).toBe('function');
      expect(typeof opts.validate).toBe('function');
      expect(agreePrice).not.toHaveBeenCalled(); // nothing is priced outside the transaction any more
    });

    it('does not ask for a re-price on an edit that cannot change the price', async () => {
      repository.findById.mockResolvedValue({ ...live, folio_total_amount: 100_000 } as any);
      repository.update.mockResolvedValue(live as any);
      const svc2 = new ReservationsService(repository, { findByIdWithDeleted: vi.fn() } as any, {} as any);

      await svc2.modifyReservation('res-e', { notes: 'late arrival' } as any, { userId: 'u1' } as any);

      const opts = repository.update.mock.calls[0]![4] as Record<string, unknown>;
      expect(opts.repriceStay).toBeUndefined();
    });

    it('refuses a change that leaves check-out on or before check-in, judged against the locked row', async () => {
      repository.findById.mockResolvedValue({ ...live, folio_total_amount: 100_000 } as any);
      repository.checkAvailability.mockResolvedValue(true);
      repository.update.mockResolvedValue(live as any);
      const svc2 = new ReservationsService(repository, { findByIdWithDeleted: vi.fn() } as any, {} as any);
      await svc2.modifyReservation('res-e', { check_out_date: new Date('2026-09-04') } as any, { userId: 'u1' } as any);

      const validate = (repository.update.mock.calls[0]![4] as { validate: (r: unknown) => void }).validate;
      // A parallel edit moved check-in to the 5th while this one only sets check-out to the 4th.
      expect(() => validate({ ...live, check_in_date: new Date('2026-09-05') })).toThrow(/Check-out date must be after check-in/);
      expect(() => validate(live)).not.toThrow();
    });

    it('a failure to move the price now fails the whole edit instead of being logged and swallowed', async () => {
      repository.findById.mockResolvedValue({ ...live, folio_total_amount: 100_000 } as any);
      repository.checkAvailability.mockResolvedValue(true);
      repository.update.mockRejectedValue(new Error('deadlock'));
      const svc2 = new ReservationsService(repository, { findByIdWithDeleted: vi.fn() } as any, {} as any);

      await expect(
        svc2.modifyReservation('res-e', { check_out_date: new Date('2026-09-04') } as any, { userId: 'u1' } as any),
      ).rejects.toThrow('deadlock');
    });
  });

  describe('markNoShow', () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);

    const dueYesterday = {
      id: 'res-n', status: 'CONFIRMED', source: 'WALK_IN', room_id: 'room-1',
      check_in_date: yesterday, check_out_date: tomorrow,
    };

    it('marks a confirmed booking whose arrival day has passed', async () => {
      repository.findById.mockResolvedValue(dueYesterday as any);
      repository.update.mockResolvedValue({ ...dueYesterday, status: 'NO_SHOW' } as any);

      const out = await service.markNoShow('res-n', { userId: 'u1' } as any);

      expect(out.status).toBe('NO_SHOW');
      expect(repository.update).toHaveBeenCalledWith(
        'res-n',
        // What it was before is kept, so the answer can be undone (091).
        expect.objectContaining({ status: 'NO_SHOW', closed_from_status: 'CONFIRMED', closed_how: 'NO_SHOW' }),
        expect.anything(),
        undefined,
        expect.objectContaining({ validate: expect.any(Function) }),
      );
    });

    // Marking someone a no-show on the morning they are due is a mistake, not a call.
    it('refuses a guest who is not due until today or later', async () => {
      repository.findById.mockResolvedValue({ ...dueYesterday, check_in_date: tomorrow } as any);
      await expect(
        service.markNoShow('res-n', { userId: 'u1' } as any),
      ).rejects.toThrow('not due to arrive until today or later');
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('refuses a guest who already checked in', async () => {
      repository.findById.mockResolvedValue({ ...dueYesterday, status: 'CHECKED_IN' } as any);
      await expect(
        service.markNoShow('res-n', { userId: 'u1' } as any),
      ).rejects.toThrow('Only a booking still waiting for its guest can be marked a no-show');
    });
  });

  describe('isReservationOverlapError', () => {
    it('matches the no-overlap exclusion violation', () => {
      expect(isReservationOverlapError({ code: '23P01', constraint: 'reservations_no_overlap' })).toBe(true);
    });
    it('ignores other errors', () => {
      expect(isReservationOverlapError({ code: '23505', constraint: 'reservations_no_overlap' })).toBe(false);
      expect(isReservationOverlapError({ code: '23P01', constraint: 'other' })).toBe(false);
      expect(isReservationOverlapError(new Error('nope'))).toBe(false);
      expect(isReservationOverlapError(null)).toBe(false);
    });
  });
});
