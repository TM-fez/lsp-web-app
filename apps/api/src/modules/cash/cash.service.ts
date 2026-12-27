import { AppError } from '../../core/errors/AppError.js';
import { todayInPropertyTZ } from '../../core/time.js';
import type { ReservationsService } from '../reservations/reservations.service.js';
import type { CashRepository } from './cash.repository.js';
import type { BankCashDTO, CashBoard, CashRequestMeta, ReceiveCashDTO } from './cash.types.js';

export class CashService {
  constructor(
    private readonly repo: CashRepository,
    private readonly reservations: ReservationsService
  ) {}

  /** Accounts and managers see everyone's cash; anyone else sees only what they hold themselves. */
  async board(propertyId: string, userId: string, seesAll: boolean): Promise<CashBoard> {
    if (seesAll) return this.repo.board(propertyId);
    return { in_hand: await this.repo.inHand(propertyId, userId), to_bank: [], banked: [] };
  }

  /**
   * (091) Cash a guest put in somebody's hand — a cleaner's as much as reception's. It is an
   * ordinary desk payment (same limits, same receipt, same lock); only the permission differs, so
   * a cleaner can record cash without being able to record any other kind of money.
   */
  async take(dto: { reservation_id: string; amount: number; note?: string }, meta: CashRequestMeta, propertyId: string): Promise<void> {
    await this.reservations.markPaid(
      dto.reservation_id,
      // Always emailed when the guest has an address: their receipt is what makes cash checkable.
      { method: 'CASH', amount: dto.amount, note: dto.note, email_receipt: true },
      meta,
      propertyId
    );
  }

  async receive(dto: ReceiveCashDTO, propertyId: string, meta: CashRequestMeta): Promise<string> {
    // The count is only worth something if it is somebody else's.
    if (dto.from_user_id === meta.userId) {
      throw AppError.conflict('Someone else has to count the cash you took yourself.');
    }
    return this.repo.receive(dto, propertyId, meta);
  }

  async bank(dto: BankCashDTO, propertyId: string, meta: CashRequestMeta): Promise<string> {
    if (dto.deposited_on > todayInPropertyTZ()) throw AppError.badRequest('The deposit date can’t be in the future.');
    return this.repo.bank(dto, propertyId, meta);
  }
}
