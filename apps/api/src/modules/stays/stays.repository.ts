import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../../db/types.js';
import { propertyToday } from '../../core/time.js';
import type { NeedsAnswerRow, OverrideRow, StayAdjustment, StayCharge, StaysRequestMeta } from './stays.types.js';

/** Days staff have to answer before the night check marks an unpaid missed arrival a no-show. */
export const ANSWER_DAYS = 2;

/** What a booking has received, net of refunds — the folio's own sum (core/money/folio.ts). */
const PAID = sql<string>`COALESCE((
  SELECT SUM(CASE WHEN i.kind = 'REFUND' THEN -i.total_amount ELSE i.total_amount END)
    FROM invoices i
   WHERE i.reservation_id = r.id AND i.deleted_at IS NULL AND i.status IN ('PAID', 'REFUNDED')), 0)`;

/**
 * May the night check close this one by itself? Only when nothing was paid, it isn't a
 * Booking.com stay (that guest paid someone else, and Booking.com decides), and it arrived after
 * the check existed — the old backlog is for people to answer. `r` = reservations.
 */
const MAY_CLOSE = sql<boolean>`(${PAID} <= 0 AND r.source <> 'BOOKING_COM'
  AND r.check_in_date >= (SELECT night_check_from FROM app_settings WHERE id = 1))`;

export class StaysRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async needsAnswer(propertyId: string): Promise<NeedsAnswerRow[]> {
    const res = await sql<NeedsAnswerRow & { paid_amount: string }>`
      SELECT r.id, r.contact_id, c.name AS guest_name, r.room_id, rm.code AS room_code, rm.name AS room_name,
             to_char(r.check_in_date, 'YYYY-MM-DD')  AS check_in_date,
             to_char(r.check_out_date, 'YYYY-MM-DD') AS check_out_date,
             r.status::text AS status, r.source, o.id AS occupancy_id,
             CASE WHEN r.status = 'CHECKED_IN' THEN 'STILL_IN'
                  WHEN r.check_out_date > ${propertyToday()} THEN 'MISSED_ARRIVAL'
                  ELSE 'PAST_STAY' END AS question,
             (CASE WHEN r.status = 'CHECKED_IN' THEN ${propertyToday()} - r.check_out_date
                   ELSE ${propertyToday()} - r.check_in_date END)::int AS days_late,
             ${PAID}::text AS paid_amount, r.folio_total_amount,
             CASE WHEN r.status <> 'CHECKED_IN' AND ${MAY_CLOSE}
                  THEN to_char(COALESCE(r.night_check_asked_on, ${propertyToday()} + 1) + ${ANSWER_DAYS}::int, 'YYYY-MM-DD')
             END AS closes_on
        FROM reservations r
        JOIN contacts c   ON c.id = r.contact_id
        JOIN rooms rm     ON rm.id = r.room_id
        JOIN buildings b  ON b.id = rm.building_id
        LEFT JOIN occupancy o ON o.reservation_id = r.id AND o.status = 'CHECKED_IN' AND o.deleted_at IS NULL
       WHERE r.deleted_at IS NULL AND b.property_id = ${propertyId}
         AND ((r.status IN ('PENDING', 'CONFIRMED') AND r.check_in_date < ${propertyToday()})
              OR (r.status = 'CHECKED_IN' AND o.id IS NOT NULL AND r.check_out_date < ${propertyToday()}))
       ORDER BY r.check_in_date DESC, r.id
    `.execute(this.db);
    return res.rows.map((r) => ({ ...r, paid_amount: Number(r.paid_amount) }));
  }

  /** Two people recording a past stay in one unit queue here; the DB constraint skips finished stays. */
  async lockUnitHistory(trx: Transaction<Database>, roomId: string): Promise<void> {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${'past-stay:' + roomId}))`.execute(trx);
  }

  /**
   * Who else was in (or is booked into) this unit on these nights? Finished stays count, which is
   * why this is not `whatBlocks`: that one is about SELLING a night, and a finished stay's night is
   * never for sale. Two guests in one bed on one night is wrong whenever it happened.
   */
  async sameNights(
    trx: Kysely<Database>,
    roomId: string,
    checkIn: string,
    checkOut: string,
    exceptId: string | null
  ): Promise<{ guest_name: string; status: string } | undefined> {
    const res = await sql<{ guest_name: string; status: string }>`
      SELECT c.name AS guest_name, r.status::text AS status
        FROM reservations r JOIN contacts c ON c.id = r.contact_id
       WHERE r.room_id = ${roomId} AND r.deleted_at IS NULL
         AND r.status NOT IN ('CANCELLED', 'NO_SHOW')
         AND (${exceptId}::uuid IS NULL OR r.id <> ${exceptId}::uuid)
         AND daterange(r.check_in_date, r.check_out_date, '[)') && daterange(${checkIn}::date, ${checkOut}::date, '[)')
       ORDER BY r.check_in_date LIMIT 1
    `.execute(trx);
    return res.rows[0];
  }

  /**
   * The record that somebody really slept there: a finished occupancy with the real days. It
   * deliberately does NOT touch the unit — whoever is in it now, and whether it is clean today,
   * has nothing to do with a stay that ended last week.
   */
  async recordFinishedOccupancy(
    trx: Transaction<Database>,
    p: { reservationId: string; roomId: string; checkIn: string; checkOut: string; guestCount: number; note: string | null },
    meta: StaysRequestMeta
  ): Promise<void> {
    const at = (day: string, hour: number) => new Date(Date.parse(`${day}T00:00:00Z`) + hour * 3_600_000);
    // 14:00 in, 10:00 out, Gaborone (UTC+2) — the usual hours; nobody noted the real ones.
    const out = new Date(Math.min(at(p.checkOut, 8).getTime(), Date.now()));
    const row = await trx
      .insertInto('occupancy')
      .values({
        reservation_id: p.reservationId,
        room_id: p.roomId,
        status: 'CHECKED_OUT',
        checked_in_at: at(p.checkIn, 12),
        checked_out_at: out,
        guest_count: p.guestCount,
        notes: p.note,
        created_by: meta.userId,
        updated_by: meta.userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.audit(trx, 'CREATE', 'occupancy', row.id, { recorded_afterwards: true, check_in: p.checkIn, check_out: p.checkOut }, meta);
  }

  async removeFinishedOccupancy(trx: Transaction<Database>, reservationId: string, meta: StaysRequestMeta): Promise<void> {
    const rows = await trx
      .updateTable('occupancy')
      .set({ deleted_at: sql`now()`, deleted_by: meta.userId, updated_by: meta.userId, updated_at: sql`now()` })
      .where('reservation_id', '=', reservationId)
      .where('status', '=', 'CHECKED_OUT')
      .where('deleted_at', 'is', null)
      .returning('id')
      .execute();
    for (const r of rows) await this.audit(trx, 'DELETE', 'occupancy', r.id, { undone: true }, meta);
  }

  async audit(
    trx: Kysely<Database>,
    action: 'CREATE' | 'UPDATE' | 'DELETE',
    entity: string,
    entityId: string,
    diff: Record<string, unknown>,
    meta: StaysRequestMeta
  ): Promise<void> {
    await trx.insertInto('audit_logs').values({
      request_id: meta.requestId ?? null,
      user_id: meta.userId,
      action,
      entity,
      entity_id: entityId,
      diff,
      ip_address: meta.ip ?? null,
    }).execute();
  }

  async charges(reservationId: string): Promise<StayCharge[]> {
    return this.db
      .selectFrom('stay_charges as s')
      .leftJoin('users as u', 'u.id', 's.created_by')
      .leftJoin('users as w', 'w.id', 's.waived_by')
      .select([
        's.id', 's.kind', 's.description', 's.amount', 's.created_at', 's.waived_at', 's.waive_reason',
        'u.name as created_by_name', 'w.name as waived_by_name',
      ])
      .where('s.reservation_id', '=', reservationId)
      .orderBy('s.created_at')
      .orderBy('s.id')
      .execute();
  }

  async adjustments(reservationId: string): Promise<StayAdjustment[]> {
    return this.db
      .selectFrom('stay_adjustments as a')
      .leftJoin('users as u', 'u.id', 'a.created_by')
      .select(['a.id', 'a.kind', 'a.old_total', 'a.new_total', 'a.reason', 'a.created_at', 'u.name as created_by_name'])
      .where('a.reservation_id', '=', reservationId)
      .orderBy('a.created_at')
      .orderBy('a.id')
      .execute();
  }

  async addAdjustment(
    trx: Transaction<Database>,
    row: { reservation_id: string; kind: 'PRICE' | 'WRITE_OFF'; old_total: number | null; new_total: number; reason: string },
    meta: StaysRequestMeta
  ): Promise<void> {
    await trx.insertInto('stay_adjustments').values({ ...row, created_by: meta.userId }).execute();
  }

  async findCharge(id: string) {
    return this.db.selectFrom('stay_charges').selectAll().where('id', '=', id).executeTakeFirst();
  }

  /**
   * The stay a cleaner standing in the unit means: whoever is in it, else whoever left it in the
   * last week. Names and days only — what a guest owes is not a cleaner's screen.
   */
  async stayInUnit(roomId: string) {
    const res = await sql<{
      reservation_id: string; guest_name: string; check_in_date: string; check_out_date: string; in_house: boolean;
    }>`
      SELECT r.id AS reservation_id, c.name AS guest_name,
             to_char(r.check_in_date, 'YYYY-MM-DD') AS check_in_date,
             to_char(r.check_out_date, 'YYYY-MM-DD') AS check_out_date,
             (o.status = 'CHECKED_IN') AS in_house
        FROM occupancy o
        JOIN reservations r ON r.id = o.reservation_id AND r.deleted_at IS NULL
        JOIN contacts c ON c.id = r.contact_id
       WHERE o.room_id = ${roomId} AND o.deleted_at IS NULL
         AND (o.status = 'CHECKED_IN' OR o.checked_out_at > now() - interval '7 days')
       ORDER BY (o.status = 'CHECKED_IN') DESC, o.checked_out_at DESC NULLS LAST
       LIMIT 1
    `.execute(this.db);
    return res.rows[0] ?? null;
  }

  /** Money → Overrides. One property, newest first, ties broken on id like every paged list. */
  async overrides(propertyId: string, page: number, limit: number): Promise<{ data: OverrideRow[]; total: number }> {
    const rows = sql`
      SELECT r.id::text AS id, 'DISCOUNT' AS kind, r.discount_approved_at AS at, u.name AS by_name, r.id AS reservation_id,
             CASE WHEN r.discount_type = 'FIXED' THEN r.discount_value END AS amount,
             concat_ws(' — ', CASE WHEN r.discount_type = 'PERCENT' THEN r.discount_value || '% off' ELSE 'Amount off' END, r.discount_reason) AS reason,
             r.room_id, NULL::uuid AS property_id
        FROM reservations r LEFT JOIN users u ON u.id = r.discount_approved_by
       WHERE r.discount_approved_at IS NOT NULL AND r.discount_value IS NOT NULL AND r.deleted_at IS NULL
      UNION ALL
      SELECT s.id::text, 'WAIVED', s.waived_at, u.name, s.reservation_id, s.amount, s.waive_reason, r.room_id, NULL
        FROM stay_charges s JOIN reservations r ON r.id = s.reservation_id LEFT JOIN users u ON u.id = s.waived_by
       WHERE s.waived_at IS NOT NULL
      UNION ALL
      SELECT a.id::text, a.kind, a.created_at, u.name, a.reservation_id,
             CASE WHEN a.old_total IS NOT NULL THEN a.old_total - a.new_total END, a.reason, r.room_id, NULL
        FROM stay_adjustments a JOIN reservations r ON r.id = a.reservation_id LEFT JOIN users u ON u.id = a.created_by
      UNION ALL
      SELECT 'night-' || r.id, 'NIGHT_CHECK', r.closed_at, 'The night check', r.id, NULL,
             'Marked a no-show: nobody answered for ' || ${ANSWER_DAYS}::int || ' days and nothing was paid', r.room_id, NULL
        FROM reservations r WHERE r.closed_how = 'NIGHT_CHECK' AND r.deleted_at IS NULL
      UNION ALL
      SELECT h.id::text, 'CASH_DIFFERENCE', h.received_at, u.name, NULL, h.expected_amount - h.counted_amount,
             h.difference_reason, NULL, h.property_id
        FROM cash_handovers h LEFT JOIN users u ON u.id = h.received_by
       WHERE h.counted_amount <> h.expected_amount
    `;
    const scoped = sql`
      FROM (${rows}) x
      LEFT JOIN rooms rm ON rm.id = x.room_id
      LEFT JOIN buildings b ON b.id = rm.building_id
      LEFT JOIN reservations res ON res.id = x.reservation_id
      LEFT JOIN contacts c ON c.id = res.contact_id
     WHERE COALESCE(x.property_id, b.property_id) = ${propertyId}`;
    const [data, count] = await Promise.all([
      sql<OverrideRow>`
        SELECT x.id, x.kind, x.at, x.by_name, x.reservation_id, x.amount, x.reason, c.name AS guest_name, rm.code AS room_code
        ${scoped} ORDER BY x.at DESC, x.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`.execute(this.db),
      sql<{ n: string }>`SELECT count(*) AS n ${scoped}`.execute(this.db),
    ]);
    return { data: data.rows, total: Number(count.rows[0]!.n) };
  }
}

export { MAY_CLOSE, PAID };
