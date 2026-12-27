import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../config/db.js';
import { authenticate } from '../../core/auth/authenticate.middleware.js';
import { authorize, authorizeAny } from '../../core/auth/authorize.middleware.js';
import { idempotent } from '../../core/middleware/idempotency.middleware.js';
import { validateBody } from '../../core/middleware/validate.middleware.js';
import { MAX_MONEY_THEBE } from '../../core/money/limits.js';
import { requireActiveProperty } from '../../core/scope/activeProperty.js';
import { createReservationsService } from '../reservations/reservations.routes.js';
import { CashController } from './cash.controller.js';
import { CashRepository } from './cash.repository.js';
import { CashService } from './cash.service.js';
import { BankCashSchema, ReceiveCashSchema } from './cash.types.js';

const TakeCashSchema = z
  .object({
    reservation_id: z.string().uuid(),
    amount: z.number().int().positive('Enter an amount above zero.').max(MAX_MONEY_THEBE),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export function createCashRouter(dbInstance = db): Router {
  const router = Router();
  const controller = new CashController(new CashService(new CashRepository(dbInstance), createReservationsService(dbInstance)));

  router.use(authenticate, requireActiveProperty);
  router.get('/', authorizeAny('cash.take', 'cash.receive'), controller.board);
  router.post('/', authorize('cash.take'), validateBody(TakeCashSchema), idempotent(dbInstance), controller.take);
  router.post('/received', authorize('cash.receive'), validateBody(ReceiveCashSchema), idempotent(dbInstance), controller.receive);
  router.post('/banked', authorize('cash.receive'), validateBody(BankCashSchema), idempotent(dbInstance), controller.bank);
  return router;
}
