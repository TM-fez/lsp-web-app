import type { NextFunction, Request, Response } from 'express';
import type { CashService } from './cash.service.js';
import type { CashRequestMeta } from './cash.types.js';

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<void>;

export class CashController {
  constructor(private readonly service: CashService) {}

  private meta(req: Request): CashRequestMeta {
    return { userId: req.user!.sub, ip: req.ip, requestId: (req as unknown as { id?: string }).id };
  }

  board: Handler = async (req, res, next) => {
    try {
      res.json(await this.service.board(req.activePropertyId!, req.user!.sub, req.user!.permissions.includes('cash.receive')));
    } catch (err) {
      next(err);
    }
  };

  take: Handler = async (req, res, next) => {
    try {
      await this.service.take(req.body, this.meta(req), req.activePropertyId!);
      // Only what a cleaner needs to see: it was recorded, and how much.
      res.status(201).json({ reservation_id: req.body.reservation_id, amount: req.body.amount });
    } catch (err) {
      next(err);
    }
  };

  receive: Handler = async (req, res, next) => {
    try {
      res.status(201).json({ id: await this.service.receive(req.body, req.activePropertyId!, this.meta(req)) });
    } catch (err) {
      next(err);
    }
  };

  bank: Handler = async (req, res, next) => {
    try {
      res.status(201).json({ id: await this.service.bank(req.body, req.activePropertyId!, this.meta(req)) });
    } catch (err) {
      next(err);
    }
  };
}
