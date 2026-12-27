import { Router } from 'express';
import { ReservationsController } from './reservations.controller.js';
import { ReservationsService } from './reservations.service.js';
import { ReservationsRepository } from './reservations.repository.js';
import { RoomsRepository } from '../rooms/rooms.repository.js';
import { PricingService } from '../pricing/pricing.service.js';
import { PricingRepository } from '../pricing/pricing.repository.js';
import { QuotesService } from '../quotes/quotes.service.js';
import { QuotesRepository } from '../quotes/quotes.repository.js';
import { HoldsRepository } from '../holds/holds.repository.js';
import { PaymentsService } from '../payments/payments.service.js';
import { PaymentsRepository } from '../payments/payments.repository.js';
import { db } from '../../config/db.js';
import { authenticate } from '../../core/auth/authenticate.middleware.js';
import { authorize } from '../../core/auth/authorize.middleware.js';
import { requireActiveProperty } from '../../core/scope/activeProperty.js';
import { validateBody } from '../../core/middleware/validate.middleware.js';
import { idempotent } from '../../core/middleware/idempotency.middleware.js';
import { CreateReservationSchema, UpdateReservationSchema, ClaimOtaBookingSchema, MarkPaidSchema, ConfirmReservationSchema } from './reservations.types.js';
import { rejectOverlappingHold } from '../holds/holds.conflicts.js';

/** The one way to build the bookings service with everything it needs to price and take money. */
export function createReservationsService(dbInstance = db): ReservationsService {
  const repository = new ReservationsRepository(dbInstance);
  const rooms = new RoomsRepository(dbInstance);
  const pricing = new PricingService(new PricingRepository(dbInstance));
  // POST /:id/mark-paid takes the payment atomically inside PaymentsRepository
  // (quote + hold + intent + receipt + the re-sized open invoice, under the booking's lock).
  const quotes = new QuotesService(new QuotesRepository(dbInstance), pricing);
  const payments = new PaymentsService(new PaymentsRepository(dbInstance), new HoldsRepository(dbInstance), quotes);
  return new ReservationsService(repository, rooms, pricing, payments);
}

export function createReservationsRouter(dbInstance = db): Router {
  const router = Router();
  const service = createReservationsService(dbInstance);
  const controller = new ReservationsController(service);

  router.use(authenticate);
  // Every reservation route is scoped to the caller's active property.
  router.use(requireActiveProperty);

  router.get('/availability', authorize('reservations.read'), controller.checkAvailability);
  // (Calendar) The front-desk board; before '/:id' so 'calendar' is never read as an id.
  router.get('/calendar', authorize('reservations.read'), controller.getCalendar);
  // (Desk) The new-booking form: free units for the dates, with prices. Also before '/:id'.
  router.get('/free-units', authorize('reservations.create'), controller.getFreeUnits);
  router.get('/', authorize('reservations.read'), controller.getReservations);
  router.get('/:id', authorize('reservations.read'), controller.getReservationById);
  // Amount-due breakdown: prices the stay + applies the (approved) discount.
  router.get('/:id/pricing', authorize('reservations.read'), controller.getPricing);
  // The money axis (migration 067): total / paid / outstanding, derived from invoices.
  // Gated on reservations.read, not a payments permission — this REPORTS money, it
  // never moves any, and anyone who can see a booking can see what it owes.
  router.get('/:id/folio', authorize('reservations.read'), controller.getFolio);
  // (Calendar drag) What a move would do — checks and price — before anything is saved. Read-only,
  // but gated like the edit it previews.
  router.get('/:id/move-preview', authorize('reservations.update'), controller.previewMove);

  router.post('/', authorize('reservations.create'), validateBody(CreateReservationSchema), rejectOverlappingHold(dbInstance), controller.createReservation);

  router.patch('/:id', authorize('reservations.update'), validateBody(UpdateReservationSchema), controller.modifyReservation);

  // Claim an imported Booking.com block: attach a real guest contact and promote it
  // to CONFIRMED (Tier 1 of the OTA contact-info plan; see service.claimOtaBooking).
  router.post('/:id/claim', authorize('reservations.update'), validateBody(ClaimOtaBookingSchema), controller.claimOtaBooking);

  // Record an off-system payment (cash/EFT/mobile money at the desk) against a
  // PENDING booking so it reaches CONFIRMED — the missing path for public-site
  // bookings, which arrive with no hold behind them. Deliberately gated on the SAME
  // permissions the equivalent cockpit flow needs end-to-end (payments.create to
  // raise the intent, payments.update to settle it), so this changes WHERE staff can
  // take a payment, never WHO may take one.
  router.post('/:id/mark-paid', authorize('payments.create', 'payments.update'), validateBody(MarkPaidSchema), idempotent(dbInstance), controller.markPaid);

  // Confirm a stay with NO money in hand (owner decision 2026-09-07, invariant 3).
  // Some clients settle after the stay, and a booking nobody has paid for is still a
  // booking the house must honour. Gated on reservations.update, deliberately NOT a new
  // permission and NOT a payments one: reception already holds payments.create +
  // payments.update (064) and could already reach CONFIRMED by recording a P1 payment,
  // so a new gate would be theatre. The audit trail is the control — the row records
  // confirmed_without_payment plus who and why.
  router.post('/:id/confirm', authorize('reservations.update'), validateBody(ConfirmReservationSchema), controller.confirmReservation);

  // Record that a confirmed guest never arrived (migration 065). Gated on
  // reservations.update, not a payment permission: this changes what the booking says
  // happened, it does not move money. No body — the id and the clock say everything.
  router.post('/:id/no-show', authorize('reservations.update'), controller.markNoShow);
  
  // Specific endpoint for cancellation could be POST /:id/cancel or DELETE /:id
  router.delete('/:id', authorize('reservations.delete'), controller.cancelReservation);
  // Permanently remove a cancelled booking from the lists (soft-delete; CANCELLED only).
  router.delete('/:id/remove', authorize('reservations.delete'), controller.removeReservation);

  // Build 2b — per-booking discount: request (operations) → approve (Tameem/admin).
  router.post('/:id/discount', authorize('reservations.discount.request'), controller.setDiscount);
  router.post('/:id/discount/approve', authorize('reservations.discount.approve'), controller.approveDiscount);
  router.delete('/:id/discount', authorize('reservations.discount.request'), controller.removeDiscount);

  return router;
}
