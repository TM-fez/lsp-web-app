import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../../db/types.js';
import { AppError } from '../../core/errors/AppError.js';
import type { BankCashDTO, BankDeposit, CashBoard, CashHandover, CashHolder, CashRequestMeta, ReceiveCashDTO } from './cash.types.js';

const RECENT_DEPOSITS = 20;

export class CashRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async inHand(propertyId: string, onlyUserId?: string): Promise<CashHolder[]> {
    let q = this.db
      .selectFrom('cash_takings as t')
      .innerJoin('users as u', 'u.id', 't.held_by')
      .select([
        't.held_by as user_id',
        'u.name',
        sql<string>`SUM(t.amount)`.as('amount'),
        sql<string>`COUNT(*)`.as('payments'),
        sql<Date>`MIN(t.taken_at)`.as('since'),
      ])
      .where('t.property_id', '=', propertyId)
      .where('t.handover_id', 'is', null)
      .groupBy(['t.held_by', 'u.name'])
      .orderBy('u.name')
      .orderBy('t.held_by');
    if (onlyUserId) q = q.where('t.held_by', '=', onlyUserId);
    return (await q.execute()).map((r) => ({ ...r, amount: Number(r.amount), payments: Number(r.payments) }));
  }

  async board(propertyId: string): Promise<CashBoard> {
    const [in_hand, to_bank, banked] = await Promise.all([
      this.inHand(propertyId),
      this.db
        .selectFrom('cash_handovers as h')
        .innerJoin('users as f', 'f.id', 'h.from_user_id')
        .innerJoin('users as r', 'r.id', 'h.received_by')
        .select([
          'h.id', 'f.name as from_name', 'r.name as received_by_name', 'h.expected_amount', 'h.counted_amount',
          'h.difference_reason', 'h.received_at',
        ])
        .where('h.property_id', '=', propertyId)
        .where('h.deposit_id', 'is', null)
        // Nothing counted is nothing to bank; it shows under Overrides as the difference it is.
        .where('h.counted_amount', '>', 0)
        .orderBy('h.received_at')
        .orderBy('h.id')
        .execute() as Promise<CashHandover[]>,
      this.db
        .selectFrom('bank_deposits as d')
        .innerJoin('users as u', 'u.id', 'd.created_by')
        .select([
          'd.id', 'd.reference', 'd.amount', 'u.name as created_by_name',
          sql<string>`to_char(d.deposited_on, 'YYYY-MM-DD')`.as('deposited_on'),
        ])
        .where('d.property_id', '=', propertyId)
        .orderBy('d.deposited_on', 'desc')
        .orderBy('d.id', 'desc')
        .limit(RECENT_DEPOSITS)
        .execute() as Promise<BankDeposit[]>,
    ]);
    return { in_hand, to_bank, banked };
  }

  /** Everything one person holds, counted in one go. Their takings are locked while it happens. */
  async receive(dto: ReceiveCashDTO, propertyId: string, meta: CashRequestMeta): Promise<string> {
    return this.db.transaction().execute(async (trx) => {
      const takings = await trx
        .selectFrom('cash_takings')
        .select(['id', 'amount'])
        .where('property_id', '=', propertyId)
        .where('held_by', '=', dto.from_user_id)
        .where('handover_id', 'is', null)
        .forUpdate()
        .execute();
      if (!takings.length) throw AppError.conflict('This person isn’t holding any cash — it may just have been handed in.');
      const expected = takings.reduce((sum, t) => sum + t.amount, 0);
      if (expected !== dto.expected_amount) {
        throw AppError.conflict('More cash was taken while you were counting. Refresh, check the new amount and count again.');
      }
      const handover = await trx
        .insertInto('cash_handovers')
        .values({
          property_id: propertyId,
          from_user_id: dto.from_user_id,
          received_by: meta.userId,
          expected_amount: expected,
          counted_amount: dto.counted_amount,
          difference_reason: dto.counted_amount === expected ? null : dto.difference_reason!,
          deposit_id: null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .updateTable('cash_takings')
        .set({ handover_id: handover.id })
        .where('id', 'in', takings.map((t) => t.id))
        .execute();
      await this.audit(trx, 'cash_handovers', handover.id, { ...dto, payments: takings.length }, meta);
      return handover.id;
    });
  }

  async bank(dto: BankCashDTO, propertyId: string, meta: CashRequestMeta): Promise<string> {
    const ids = [...new Set(dto.handover_ids)];
    return this.db.transaction().execute(async (trx) => {
      const rows = await trx
        .selectFrom('cash_handovers')
        .select(['id', 'counted_amount'])
        .where('id', 'in', ids)
        .where('property_id', '=', propertyId)
        .where('deposit_id', 'is', null)
        .forUpdate()
        .execute();
      if (rows.length !== ids.length) throw AppError.conflict('Some of this cash has already been banked. Refresh and try again.');
      const amount = rows.reduce((sum, r) => sum + r.counted_amount, 0);
      if (amount <= 0) throw AppError.badRequest('There is no cash in what you chose, so there is nothing to bank.');
      const deposit = await trx
        .insertInto('bank_deposits')
        .values({
          property_id: propertyId,
          reference: dto.reference,
          amount,
          deposited_on: new Date(`${dto.deposited_on}T00:00:00Z`),
          created_by: meta.userId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx.updateTable('cash_handovers').set({ deposit_id: deposit.id }).where('id', 'in', ids).execute();
      await this.audit(trx, 'bank_deposits', deposit.id, { ...dto, amount }, meta);
      return deposit.id;
    });
  }

  private async audit(
    trx: Transaction<Database>, entity: string, id: string, diff: Record<string, unknown>, meta: CashRequestMeta
  ): Promise<void> {
    await trx.insertInto('audit_logs').values({
      request_id: meta.requestId ?? null,
      user_id: meta.userId,
      action: 'CREATE',
      entity,
      entity_id: id,
      diff,
      ip_address: meta.ip ?? null,
    }).execute();
  }
}
