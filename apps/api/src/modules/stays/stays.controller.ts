import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../core/errors/AppError.js';
import { parsePageQuery } from '../../core/http/pagination.js';
import { propertyScopeForUser } from '../../core/scope/propertyScope.js';
import type { StaysService } from './stays.service.js';
import { AnswerPreviewQuerySchema, type StaysRequestMeta } from './stays.types.js';

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<void>;

export class StaysController {
  constructor(private readonly service: StaysService) {}

  private meta(req: Request): StaysRequestMeta {
    return { userId: req.user!.sub, ip: req.ip, requestId: (req as unknown as { id?: string }).id };
  }

  /** A manager is whoever may set a price: admin and operations. */
  private isManager(req: Request): boolean {
    return req.user!.permissions.includes('stay_price.set');
  }

  needsAnswer: Handler = async (req, res, next) => {
    try {
      res.json({ data: await this.service.needsAnswer(req.activePropertyId!) });
    } catch (err) {
      next(err);
    }
  };

  stayInUnit: Handler = async (req, res, next) => {
    try {
      res.json({ data: await this.service.stayInUnit(req.params.roomId as string) });
    } catch (err) {
      next(err);
    }
  };

  overrides: Handler = async (req, res, next) => {
    try {
      const { page, limit } = parsePageQuery(req.query);
      res.json({ ...(await this.service.overrides(req.activePropertyId!, page, limit)), page, limit });
    } catch (err) {
      next(err);
    }
  };

  recordStay: Handler = async (req, res, next) => {
    try {
      res.json(await this.service.recordStay(req.params.id as string, req.body, this.meta(req)));
    } catch (err) {
      next(err);
    }
  };

  previewAnswers: Handler = async (req, res, next) => {
    try {
      const parsed = AnswerPreviewQuerySchema.safeParse(req.query);
      if (!parsed.success) throw AppError.badRequest(parsed.error.issues[0]?.message ?? 'Tick the bookings again.');
      res.json({ data: await this.service.previewAnswers(parsed.data.ids, parsed.data.answer, req.activePropertyId!) });
    } catch (err) {
      next(err);
    }
  };

  answerMany: Handler = async (req, res, next) => {
    try {
      res.json({ data: await this.service.answerMany(req.body, this.meta(req), req.activePropertyId!) });
    } catch (err) {
      next(err);
    }
  };

  undoMany: Handler = async (req, res, next) => {
    try {
      res.json({ data: await this.service.undoMany(req.body.ids, this.meta(req), req.activePropertyId!, this.isManager(req)) });
    } catch (err) {
      next(err);
    }
  };

  recordNewPastStay: Handler = async (req, res, next) => {
    try {
      const scope = await propertyScopeForUser(req.user!.sub, req.user!.role);
      res.status(201).json(
        await this.service.recordNewPastStay(req.body, this.meta(req), req.activePropertyId!, {
          userId: req.user!.sub,
          propertyIds: scope.ids,
        })
      );
    } catch (err) {
      next(err);
    }
  };

  undo: Handler = async (req, res, next) => {
    try {
      res.json(await this.service.undo(req.params.id as string, this.meta(req), this.isManager(req)));
    } catch (err) {
      next(err);
    }
  };

  bill: Handler = async (req, res, next) => {
    try {
      res.json(await this.service.bill(req.params.id as string, this.isManager(req)));
    } catch (err) {
      next(err);
    }
  };

  addCharge: Handler = async (req, res, next) => {
    try {
      res.status(201).json(await this.service.addCharge(req.params.id as string, req.body, this.meta(req)));
    } catch (err) {
      next(err);
    }
  };

  waiveCharge: Handler = async (req, res, next) => {
    try {
      await this.service.waiveCharge(req.params.id as string, req.body, this.meta(req));
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  };

  setPrice: Handler = async (req, res, next) => {
    try {
      await this.service.setPrice(req.params.id as string, req.body, this.meta(req));
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  };

  writeOff: Handler = async (req, res, next) => {
    try {
      await this.service.writeOff(req.params.id as string, req.body, this.meta(req));
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  };
}
