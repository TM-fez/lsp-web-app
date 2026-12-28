import type { Request, Response, NextFunction } from 'express';
import { ReservationsService } from './reservations.service.js';
import { ReservationStatusEnum, ReservationSourceEnum, StayStageEnum, SetDiscountSchema, CalendarQuerySchema, MovePreviewQuerySchema, FreeUnitsQuerySchema } from './reservations.types.js';
import type { CreateReservationDTO, UpdateReservationDTO, ClaimOtaBookingDTO, MarkPaidDTO, ConfirmReservationDTO } from './reservations.types.js';
import { AppError } from '../../core/errors/AppError.js';
import { parsePageQuery } from '../../core/http/pagination.js';
import { propertyScopeForUser } from '../../core/scope/propertyScope.js';
import type { ContactViewer } from '../../core/scope/contactScope.js';

export class ReservationsController {
  constructor(private readonly service: ReservationsService) {}

  private getRequestMeta(req: Request) {
    // user id is carried in the JWT payload's `sub` claim (not `id`).
    return {
      userId: (req as any).user?.sub,
      ip: req.ip,
      requestId: (req as any).id,
    };
  }

  /** (Audit H-2) Whose guest list a linked contact must be in. */
  private async contactViewer(req: Request): Promise<ContactViewer> {
    const user = req.user!;
    const scope = await propertyScopeForUser(user.sub, user.role);
    return { userId: user.sub, propertyIds: scope.ids };
  }

  getReservations = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit } = parsePageQuery(req.query);
      
      const search = req.query.search as string | undefined;
      const statusRaw = req.query.status;
      const status = statusRaw ? ReservationStatusEnum.parse(statusRaw) : undefined;
      const sourceRaw = req.query.source;
      const source = sourceRaw ? ReservationSourceEnum.parse(sourceRaw) : undefined;
      const stage = req.query.stage ? StayStageEnum.parse(req.query.stage) : undefined;
      const room_id = req.query.room_id as string | undefined;
      const contact_id = req.query.contact_id as string | undefined;
      // Property scope is server-enforced: always the validated active property,
      // never a client-supplied query param.
      const property_id = req.activePropertyId;

      const result = await this.service.getReservations(
        { search, status, stage, source, room_id, contact_id, property_id },
        { page, limit }
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  };

  getCalendar = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = CalendarQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw AppError.badRequest(parsed.error.issues[0]?.message ?? 'Choose a start date and a number of days.');
      }
      res.json(await this.service.getCalendar(parsed.data, req.activePropertyId as string));
    } catch (err) {
      next(err);
    }
  };

  previewMove = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = MovePreviewQuerySchema.safeParse(req.query);
      if (!parsed.success) throw AppError.badRequest(parsed.error.issues[0]?.message ?? 'Choose the new unit or dates.');
      res.json(await this.service.previewMove(req.params.id as string, parsed.data, req.activePropertyId as string, req.user?.role === 'admin'));
    } catch (err) {
      next(err);
    }
  };

  getFreeUnits = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = FreeUnitsQuerySchema.safeParse(req.query);
      if (!parsed.success) throw AppError.badRequest(parsed.error.issues[0]?.message ?? 'Choose the dates.');
      res.json(await this.service.freeUnits(parsed.data, req.activePropertyId as string));
    } catch (err) {
      next(err);
    }
  };

  getReservationById = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const reservation = await this.service.getReservationDetail(req.params.id as string, req.activePropertyId);
      res.json(reservation);
    } catch (err) {
      next(err);
    }
  };

  checkAvailability = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { room_id, check_in_date, check_out_date } = req.query;
      if (!room_id || !check_in_date || !check_out_date) {
        res.status(400).json({ error: 'Missing required query params' });
        return;
      }
      const isAvailable = await this.service.checkAvailability(
        room_id as string, 
        new Date(check_in_date as string), 
        new Date(check_out_date as string)
      );
      res.json({ available: isAvailable });
    } catch (err) {
      next(err);
    }
  };

  createReservation = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const dto = req.body as CreateReservationDTO;
      const meta = this.getRequestMeta(req);
      const reservation = await this.service.createReservation(dto, meta, req.activePropertyId, await this.contactViewer(req));
      res.status(201).json(reservation);
    } catch (err) {
      next(err);
    }
  };

  modifyReservation = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const dto = req.body as UpdateReservationDTO;
      const meta = this.getRequestMeta(req);
      const reservation = await this.service.modifyReservation(
        req.params.id as string,
        dto,
        meta,
        req.activePropertyId,
        // (Round 11) Only an admin may correct an in-house guest's arrival day.
        req.user?.role === 'admin',
        await this.contactViewer(req)
      );
      res.json(reservation);
    } catch (err) {
      next(err);
    }
  };

  getPricing = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.service.priceReservation(req.params.id as string, req.activePropertyId));
    } catch (err) {
      next(err);
    }
  };

  confirmReservation = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const dto = req.body as ConfirmReservationDTO;
      const meta = this.getRequestMeta(req);
      res.json(await this.service.confirmWithoutPayment(req.params.id as string, dto, meta, req.activePropertyId));
    } catch (err) {
      next(err);
    }
  };

  getFolio = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.service.getFolio(req.params.id as string, req.activePropertyId));
    } catch (err) {
      next(err);
    }
  };

  claimOtaBooking = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const dto = req.body as ClaimOtaBookingDTO;
      const meta = this.getRequestMeta(req);
      res.json(await this.service.claimOtaBooking(req.params.id as string, dto, meta, req.activePropertyId, await this.contactViewer(req)));
    } catch (err) {
      next(err);
    }
  };

  markPaid = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const dto = req.body as MarkPaidDTO;
      const meta = this.getRequestMeta(req);
      res.json(await this.service.markPaid(req.params.id as string, dto, meta, req.activePropertyId));
    } catch (err) {
      next(err);
    }
  };

  markNoShow = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const meta = this.getRequestMeta(req);
      res.json(await this.service.markNoShow(req.params.id as string, meta, req.activePropertyId));
    } catch (err) {
      next(err);
    }
  };

  setDiscount = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const dto = SetDiscountSchema.parse(req.body);
      const meta = this.getRequestMeta(req);
      const canApprove = (((req as any).user?.permissions ?? []) as string[]).includes('reservations.discount.approve');
      res.json(await this.service.setDiscount(req.params.id as string, dto, meta, canApprove, req.activePropertyId));
    } catch (err) {
      next(err);
    }
  };

  approveDiscount = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.service.approveDiscount(req.params.id as string, this.getRequestMeta(req), req.activePropertyId));
    } catch (err) {
      next(err);
    }
  };

  removeDiscount = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.service.removeDiscount(req.params.id as string, this.getRequestMeta(req), req.activePropertyId));
    } catch (err) {
      next(err);
    }
  };

  cancelReservation = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const meta = this.getRequestMeta(req);
      const reservation = await this.service.cancelReservation(req.params.id as string, meta, req.activePropertyId);
      res.json(reservation);
    } catch (err) {
      next(err);
    }
  };

  removeReservation = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const meta = this.getRequestMeta(req);
      await this.service.removeReservation(req.params.id as string, meta, req.activePropertyId);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };
}
