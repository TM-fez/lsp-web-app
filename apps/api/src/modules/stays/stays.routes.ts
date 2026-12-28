import { Router } from 'express';
import { sql, type Kysely } from 'kysely';
import { db } from '../../config/db.js';
import type { Database } from '../../db/types.js';
import { authenticate } from '../../core/auth/authenticate.middleware.js';
import { authorize, authorizeAny } from '../../core/auth/authorize.middleware.js';
import { idempotent } from '../../core/middleware/idempotency.middleware.js';
import { validateBody } from '../../core/middleware/validate.middleware.js';
import { requireActiveProperty } from '../../core/scope/activeProperty.js';
import { propertyOfReservation, propertyOfRoom, requireInActiveProperty } from '../../core/scope/propertyOf.js';
import { StaysController } from './stays.controller.js';
import { StaysService } from './stays.service.js';
import {
  AddChargeSchema, AnswerManySchema, NewPastStaySchema, RecordStaySchema, SetPriceSchema, UndoManySchema, WaiveChargeSchema, WriteOffSchema,
} from './stays.types.js';

async function propertyOfCharge(dbi: Kysely<Database>, id: string): Promise<string | null> {
  const res = await sql<{ reservation_id: string }>`SELECT reservation_id FROM stay_charges WHERE id = ${id}`.execute(dbi);
  return res.rows[0] ? propertyOfReservation(dbi, res.rows[0].reservation_id) : null;
}

export function createStaysRouter(dbInstance = db): Router {
  const router = Router();
  const controller = new StaysController(new StaysService(dbInstance));
  const mine = requireInActiveProperty(dbInstance, propertyOfReservation, 'Booking');
  const unitMine = requireInActiveProperty(dbInstance, propertyOfRoom, 'Unit', 'roomId');
  const chargeMine = requireInActiveProperty(dbInstance, propertyOfCharge, 'Charge');

  router.use(authenticate, requireActiveProperty);

  router.get('/needs-answer', authorize('reservations.read'), controller.needsAnswer);
  // Every change made by hand to what guests pay — for whoever watches the money.
  router.get('/overrides', authorize('invoices.read'), controller.overrides);
  // A cleaner picks a UNIT, not a booking; this says whose stay the charge or the cash is for.
  router.get('/unit/:roomId', authorizeAny('stay_charges.create', 'cash.take'), unitMine, controller.stayInUnit);

  // Several old bookings, one answer. Each id is checked against the active property in the service.
  // No idempotent(): answering twice changes nothing, and answering again after an Undo must work.
  router.get('/answer-preview', authorize('reservations.update'), controller.previewAnswers);
  router.post('/answer-many', authorize('reservations.update'), validateBody(AnswerManySchema), controller.answerMany);
  router.post('/undo-many', authorize('reservations.update'), validateBody(UndoManySchema), controller.undoMany);

  router.post('/past', authorize('reservations.create'), validateBody(NewPastStaySchema), idempotent(dbInstance), controller.recordNewPastStay);
  router.post('/charges/:id/waive', authorize('stay_charges.waive'), chargeMine, validateBody(WaiveChargeSchema), controller.waiveCharge);

  router.get('/:id/bill', authorize('reservations.read'), mine, controller.bill);
  router.post('/:id/stayed', authorize('reservations.update'), mine, validateBody(RecordStaySchema), controller.recordStay);
  router.post('/:id/undo', authorize('reservations.update'), mine, controller.undo);
  router.post('/:id/charges', authorize('stay_charges.create'), mine, validateBody(AddChargeSchema), idempotent(dbInstance), controller.addCharge);
  router.post('/:id/price', authorize('stay_price.set'), mine, validateBody(SetPriceSchema), idempotent(dbInstance), controller.setPrice);
  router.post('/:id/write-off', authorize('stay_debt.write_off'), mine, validateBody(WriteOffSchema), idempotent(dbInstance), controller.writeOff);

  return router;
}
