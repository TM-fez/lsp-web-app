import { createHash } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { holdersOf } from '../../core/auth/holders.js';
import { logger } from '../../core/logger.js';
import { describeThebe } from '../../core/money/folio.js';
import { LONG_STAY_NIGHTS, monthlySchedule, scheduleStatus } from '../../core/money/longStay.js';
import { PROPERTY_TIMEZONE, todayInPropertyTZ } from '../../core/time.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { notifications as sharedNotifications } from '../notifications/notifications.routes.js';
import { createReservationsService } from '../reservations/reservations.routes.js';
import { findOrphanedBookings } from '../reservations/reservations.orphans.js';
import { ANSWER_DAYS, MAY_CLOSE, PAID } from './stays.repository.js';

/**
 * (091) The night check — the app looking after itself once a night, from 00:30 in Gaborone.
 *
 * The rule it is built on: it ASKS, and it only ever closes the one case where nothing can be
 * lost — a guest who never came, on a booking nobody paid for, that staff left unanswered for two
 * days. It never checks anybody out (a guest still asleep in the unit must not read as gone), and
 * never touches a booking with money on it, a Booking.com stay, or the backlog from before it
 * existed. Anything it closes can be put back from the booking.
 *
 * Every step is safe to run twice: a restart at 01:00 repeats the night without repeating an alert.
 */
export interface NightCheckResult {
  asked: number;
  closed: number;
  weeklyCleans: number;
  problems: number;
}
export const NO_NIGHT_CHECK: NightCheckResult = { asked: 0, closed: 0, weeklyCleans: 0, problems: 0 };

/** Cash still with the person who took it after this many days is chased. */
export const CASH_DAYS = 2;
const WEEKLY_CLEAN_DAYS = 7;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export async function runNightCheck(
  db: Kysely<Database>,
  notify: Pick<NotificationsService, 'notify'> = sharedNotifications,
  today: string = todayInPropertyTZ()
): Promise<NightCheckResult> {
  const actor = await db.selectFrom('users').select('id').orderBy('created_at').orderBy('id').limit(1).executeTakeFirst();
  if (!actor) return NO_NIGHT_CHECK;

  const result = { ...NO_NIGHT_CHECK };
  // One step failing (a bad row, a lost connection) must not cost the night's other jobs.
  const step = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (err) {
      logger.error({ err }, `[night check] ${name} failed`);
    }
  };

  // Close first, ask second: a booking first asked about tonight gets its full time to answer.
  await step('closing unanswered no-shows', async () => { result.closed = await closeUnanswered(db, actor.id, today); });
  await step('asking', async () => { result.asked = await ask(db, notify, today); });
  await step('telling managers', () => tellManagers(db, notify, today));
  await step('cash reminders', () => remindCash(db, notify, today));
  await step('monthly payments', () => remindMonthly(db, notify, today));
  await step('weekly cleans', async () => { result.weeklyCleans = await openWeeklyCleans(db, actor.id, today); });
  await step('self-check', async () => { result.problems = await selfCheck(db, notify, today); });
  return result;
}

async function closeUnanswered(db: Kysely<Database>, actorId: string, today: string): Promise<number> {
  const rows = await sql<{ id: string }>`
    SELECT r.id FROM reservations r
     WHERE r.deleted_at IS NULL AND r.status IN ('PENDING', 'CONFIRMED')
       AND r.check_in_date < ${today}::date
       AND r.night_check_asked_on <= ${today}::date - ${ANSWER_DAYS}::int
       AND ${MAY_CLOSE}
  `.execute(db);
  const service = createReservationsService(db);
  let closed = 0;
  for (const { id } of rows.rows) {
    try {
      // The ordinary no-show: same lock, same audit row, same voided invoice as a person's.
      await service.markNoShow(id, { userId: actorId, ip: undefined, requestId: undefined }, undefined, 'NIGHT_CHECK');
      closed += 1;
    } catch (err) {
      logger.warn({ err, reservationId: id }, '[night check] left a booking alone');
    }
  }
  return closed;
}

/** One alert per property per day, however many bookings are waiting: twenty would be ignored. */
async function ask(db: Kysely<Database>, notify: Pick<NotificationsService, 'notify'>, today: string): Promise<number> {
  const asked = await sql<{ id: string }>`
    UPDATE reservations SET night_check_asked_on = ${today}::date
     WHERE deleted_at IS NULL AND status IN ('PENDING', 'CONFIRMED')
       AND check_in_date < ${today}::date AND night_check_asked_on IS NULL
     RETURNING id
  `.execute(db);

  const waiting = await sql<{ property_id: string; missed: number; still_in: number }>`
    SELECT b.property_id,
           COUNT(*) FILTER (WHERE r.status <> 'CHECKED_IN')::int AS missed,
           COUNT(*) FILTER (WHERE r.status = 'CHECKED_IN')::int  AS still_in
      FROM reservations r JOIN rooms rm ON rm.id = r.room_id JOIN buildings b ON b.id = rm.building_id
     WHERE r.deleted_at IS NULL
       AND ((r.status IN ('PENDING', 'CONFIRMED') AND r.check_in_date < ${today}::date)
            OR (r.status = 'CHECKED_IN' AND r.check_out_date < ${today}::date))
     GROUP BY b.property_id
  `.execute(db);
  for (const w of waiting.rows) {
    const parts = [
      w.missed ? `${plural(w.missed, 'guest')} never checked in — did they stay?` : null,
      w.still_in ? `${plural(w.still_in, 'guest')} past their leaving day — have they left?` : null,
    ].filter(Boolean);
    await notify.notify(
      { userIds: await holdersOf(db, 'reservations.update', w.property_id) },
      {
        propertyId: w.property_id,
        type: 'night_check.needs_answer',
        title: `${plural(w.missed + w.still_in, 'booking')} ${w.missed + w.still_in === 1 ? 'needs' : 'need'} an answer`,
        body: `${parts.join(' ')} Answer them on Today.`,
        link: '/',
        dedupKey: `night_check.needs_answer:${w.property_id}:${today}`,
      }
    );
  }
  return asked.rows.length;
}

/** Unanswered for two days and not something the check may close by itself: a manager decides. */
async function tellManagers(db: Kysely<Database>, notify: Pick<NotificationsService, 'notify'>, today: string): Promise<void> {
  const rows = await sql<{ id: string; guest_name: string; room_code: string; property_id: string; source: string; paid: string }>`
    SELECT r.id, c.name AS guest_name, rm.code AS room_code, b.property_id, r.source, ${PAID}::text AS paid
      FROM reservations r
      JOIN contacts c ON c.id = r.contact_id JOIN rooms rm ON rm.id = r.room_id JOIN buildings b ON b.id = rm.building_id
     WHERE r.deleted_at IS NULL AND r.status IN ('PENDING', 'CONFIRMED') AND r.check_in_date < ${today}::date
       AND r.night_check_asked_on <= ${today}::date - ${ANSWER_DAYS}::int
       AND r.night_check_alerted_on IS NULL
       AND NOT ${MAY_CLOSE}
  `.execute(db);
  const byProperty = new Map<string, typeof rows.rows>();
  for (const r of rows.rows) byProperty.set(r.property_id, [...(byProperty.get(r.property_id) ?? []), r]);

  for (const [propertyId, list] of byProperty) {
    const named = list
      .slice(0, 3)
      .map((r) => `${r.guest_name} (${r.room_code}${Number(r.paid) > 0 ? `, paid ${describeThebe(Number(r.paid))}` : ''})`)
      .join(', ');
    await notify.notify(
      { userIds: await holdersOf(db, 'stay_price.set', propertyId) },
      {
        propertyId,
        type: 'night_check.manager',
        title: `Nobody has said what happened to ${plural(list.length, 'booking')}`,
        body: `${named}${list.length > 3 ? ` and ${list.length - 3} more` : ''}. The app won’t close ${list.length === 1 ? 'it' : 'these'} by itself — please answer on Today.`,
        link: '/',
        dedupKey: `night_check.manager:${propertyId}:${today}`,
      }
    );
    // After the alert is out, not before: a failure in between repeats an alert, never loses one.
    await db
      .updateTable('reservations')
      .set({ night_check_alerted_on: new Date(`${today}T00:00:00Z`) })
      .where('id', 'in', list.map((r) => r.id))
      .execute();
  }
}

async function remindCash(db: Kysely<Database>, notify: Pick<NotificationsService, 'notify'>, today: string): Promise<void> {
  const rows = await sql<{ property_id: string; user_id: string; name: string; amount: string }>`
    SELECT t.property_id, t.held_by AS user_id, u.name, SUM(t.amount)::text AS amount
      FROM cash_takings t JOIN users u ON u.id = t.held_by
     WHERE t.handover_id IS NULL
     GROUP BY t.property_id, t.held_by, u.name
    HAVING MIN(t.taken_at AT TIME ZONE ${PROPERTY_TIMEZONE})::date <= ${today}::date - ${CASH_DAYS}::int
  `.execute(db);
  for (const r of rows.rows) {
    const people = await holdersOf(db, 'cash.receive', r.property_id);
    await notify.notify(
      { userIds: [...people, r.user_id] },
      {
        propertyId: r.property_id,
        type: 'reminder.cash_in_hand',
        title: `${r.name} still has ${describeThebe(Number(r.amount))} in cash`,
        body: `It was taken ${CASH_DAYS} or more days ago and hasn’t been handed in.`,
        link: people.includes(r.user_id) ? '/cash' : '/',
        dedupKey: `reminder.cash_in_hand:${r.property_id}:${r.user_id}:${today}`,
      }
    );
  }
}

/** Long stays pay monthly, in advance. Once per part that has fallen due and isn't covered. */
async function remindMonthly(db: Kysely<Database>, notify: Pick<NotificationsService, 'notify'>, today: string): Promise<void> {
  const rows = await sql<{
    id: string; guest_name: string; room_code: string; property_id: string; ci: string; co: string; total: number; paid: string;
  }>`
    SELECT r.id, c.name AS guest_name, rm.code AS room_code, b.property_id, r.folio_total_amount AS total, ${PAID}::text AS paid,
           to_char(r.check_in_date, 'YYYY-MM-DD') AS ci, to_char(r.check_out_date, 'YYYY-MM-DD') AS co
      FROM reservations r
      JOIN contacts c ON c.id = r.contact_id JOIN rooms rm ON rm.id = r.room_id JOIN buildings b ON b.id = rm.building_id
     WHERE r.deleted_at IS NULL AND r.status IN ('CONFIRMED', 'CHECKED_IN') AND r.folio_total_amount IS NOT NULL
       AND r.check_in_date <= ${today}::date AND r.check_out_date - r.check_in_date >= ${LONG_STAY_NIGHTS}::int
  `.execute(db);
  for (const r of rows.rows) {
    const { due_now, first_unpaid } = scheduleStatus(monthlySchedule(r.ci, r.co, r.total), Number(r.paid), today);
    if (due_now <= 0 || !first_unpaid) continue;
    await notify.notify(
      { userIds: await holdersOf(db, 'payments.create', r.property_id) },
      {
        propertyId: r.property_id,
        type: 'reminder.monthly_payment',
        title: `Monthly payment due — ${r.guest_name}, ${r.room_code}`,
        body: `${describeThebe(due_now)} should have been paid by now on this long stay.`,
        entityType: 'reservations',
        entityId: r.id,
        link: `/reservations/${r.id}`,
        dedupKey: `reminder.monthly_payment:${r.id}:${first_unpaid.due_on}:${today.slice(0, 7)}`,
      }
    );
  }
}

/** A long-stay guest's unit is cleaned every week, not only when they leave. */
async function openWeeklyCleans(db: Kysely<Database>, actorId: string, today: string): Promise<number> {
  return db.transaction().execute(async (trx) => {
    const opened = await sql<{ id: string; room_id: string }>`
      INSERT INTO housekeeping_tasks (room_id, occupancy_id, status, kind, created_by, updated_by)
      SELECT o.room_id, o.id, 'OPEN', 'WEEKLY', ${actorId}::uuid, ${actorId}::uuid
        FROM occupancy o JOIN reservations r ON r.id = o.reservation_id AND r.deleted_at IS NULL
       WHERE o.status = 'CHECKED_IN' AND o.deleted_at IS NULL
         AND r.check_out_date - r.check_in_date >= ${LONG_STAY_NIGHTS}::int
         -- Not in the last week of the stay: the full clean when they leave is days away.
         AND r.check_out_date > ${today}::date + 2
         AND ${today}::date - GREATEST(
               (o.checked_in_at AT TIME ZONE ${PROPERTY_TIMEZONE})::date,
               (SELECT MAX((t.completed_at AT TIME ZONE ${PROPERTY_TIMEZONE})::date) FROM housekeeping_tasks t
                 WHERE t.room_id = o.room_id AND t.status = 'DONE' AND t.deleted_at IS NULL)
             ) >= ${WEEKLY_CLEAN_DAYS}::int
      ON CONFLICT DO NOTHING
      RETURNING id, room_id
    `.execute(trx);
    if (opened.rows.length) {
      await trx.insertInto('audit_logs').values(
        opened.rows.map((t) => ({
          user_id: actorId, action: 'CREATE' as const, entity: 'housekeeping_tasks', entity_id: t.id,
          diff: { room_id: t.room_id, kind: 'WEEKLY', reason: 'weekly clean for a long stay' },
        }))
      ).execute();
    }
    return opened.rows.length;
  });
}

/** Things that should never be true. If one is, admins hear about it before a guest does. */
export async function findProblems(db: Kysely<Database>): Promise<string[]> {
  const orphans = await findOrphanedBookings(db);
  const others = await sql<{ code: string; what: string }>`
    SELECT 'LSP-' || upper(left(reservation_id::text, 6)) AS code, 'has more than one open invoice' AS what
      FROM invoices WHERE deleted_at IS NULL AND kind <> 'REFUND' AND status IN ('ISSUED', 'PARTIALLY_PAID') AND reservation_id IS NOT NULL
     GROUP BY reservation_id HAVING COUNT(*) > 1
    UNION ALL
    SELECT 'LSP-' || upper(left(r.id::text, 6)), 'says checked in, but nobody is recorded in the unit'
      FROM reservations r
     WHERE r.deleted_at IS NULL AND r.status = 'CHECKED_IN'
       AND NOT EXISTS (SELECT 1 FROM occupancy o WHERE o.reservation_id = r.id AND o.status = 'CHECKED_IN' AND o.deleted_at IS NULL)
    UNION ALL
    SELECT 'Unit ' || rm.code, 'says occupied, but nobody is recorded in it'
      FROM rooms rm
     WHERE rm.deleted_at IS NULL AND rm.status = 'OCCUPIED'
       AND NOT EXISTS (SELECT 1 FROM occupancy o WHERE o.room_id = rm.id AND o.status = 'CHECKED_IN' AND o.deleted_at IS NULL)
     ORDER BY 1, 2
  `.execute(db);
  return [
    ...orphans.map((o) => `LSP-${o.reservation_id.slice(0, 6).toUpperCase()} belongs to a deleted unit or guest`),
    ...others.rows.map((r) => `${r.code} ${r.what}`),
  ];
}

async function selfCheck(db: Kysely<Database>, notify: Pick<NotificationsService, 'notify'>, today: string): Promise<number> {
  const problems = await findProblems(db);
  if (!problems.length) return 0;
  logger.error({ problems }, '[night check] records that disagree with each other');
  // The same unfixed problem is worth saying once a month, not every morning.
  const print = createHash('sha256').update(problems.join('|')).digest('hex').slice(0, 16);
  await notify.notify(
    { userIds: await holdersOf(db, 'settings.update', null) },
    {
      type: 'night_check.problem',
      title: `The app found ${plural(problems.length, 'record')} that ${problems.length === 1 ? 'doesn’t' : 'don’t'} add up`,
      body: `${problems.slice(0, 3).join('. ')}${problems.length > 3 ? `, and ${problems.length - 3} more` : ''}. Show this to whoever looks after the app.`,
      link: '/',
      dedupKey: `night_check.problem:${print}:${today.slice(0, 7)}`,
    }
  );
  return problems.length;
}

/** Runs once per Gaborone day, at the first tick from 00:30 — or on start-up if that was missed. */
export function createNightCheckSweeper(
  db: Kysely<Database>,
  now: () => Date = () => new Date(),
  run: (today: string) => Promise<NightCheckResult> = (today) => runNightCheck(db, sharedNotifications, today)
): () => Promise<NightCheckResult> {
  let lastDay: string | null = null;
  return async () => {
    // "From 00:30" is the same as "half an hour ago it was already today".
    const day = todayInPropertyTZ(new Date(now().getTime() - 30 * 60_000));
    if (day === lastDay || day !== todayInPropertyTZ(now())) return NO_NIGHT_CHECK;
    lastDay = day;
    return run(day);
  };
}
