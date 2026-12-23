/**
 * Requires a running PostgreSQL instance with migrations applied (lsp_test).
 *
 * (Review 2026-12) A guest past their leaving day but still in the unit: tonight must not be
 * sold on top of them — by staff, by the public page or by Booking.com — and checking them out
 * asks about the nights and the money instead of silently writing both off. Also: a closed unit
 * is published to Booking.com as busy.
 *
 * Unit type STANDARD, serialised across suites with the advisory lock (one active plan per type).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../../../src/config/db.js';
import { ReservationsService } from '../../../src/modules/reservations/reservations.service.js';
import { ReservationsRepository } from '../../../src/modules/reservations/reservations.repository.js';
import { RoomsRepository } from '../../../src/modules/rooms/rooms.repository.js';
import { PricingService } from '../../../src/modules/pricing/pricing.service.js';
import { PricingRepository } from '../../../src/modules/pricing/pricing.repository.js';
import { AvailabilityRepository } from '../../../src/modules/availability/availability.repository.js';
import { CheckinsService } from '../../../src/modules/checkins/checkins.service.js';
import { CheckinsRepository } from '../../../src/modules/checkins/checkins.repository.js';
import { ChannelRepository } from '../../../src/modules/channel/channel.repository.js';
import { ChannelService } from '../../../src/modules/channel/channel.service.js';
import { todayInPropertyTZ } from '../../../src/core/time.js';
import { lockUnitType } from '../helpers/unitTypeLock.js';

const uniq = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const NIGHTLY = 50_000;
const meta = () => ({ userId, ip: '127.0.0.1', requestId: randomUUID() }) as never;
const repo = new ReservationsRepository(db);
const service = new ReservationsService(repo, new RoomsRepository(db), new PricingService(new PricingRepository(db)));
const checkins = new CheckinsService(new CheckinsRepository(db), service);
const feeds = new ChannelService(new ChannelRepository(db));

let releaseUnitType: () => Promise<void>;
let userId: string, propId: string, bldId: string, planId: string, guestId: string;
const roomIds: string[] = [];
const reservationIds: string[] = [];

const day = (offset: number) => {
  const d = new Date(`${todayInPropertyTZ()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const ymd = (offset: number) => day(offset).replace(/-/g, '');

async function unit(code: string) {
  const row = await db.insertInto('rooms').values({
    name: code, code: `RV-${code}-${uniq}`, type: 'STANDARD', capacity: 2,
    building_id: bldId, created_by: userId, updated_by: userId,
  }).returning(['id', 'ical_token']).executeTakeFirstOrThrow();
  roomIds.push(row.id);
  return row;
}

/** A guest in the unit since `from`, booked until `to`, with an agreed total of its nights. */
async function inHouse(roomId: string, from: number, to: number) {
  const reservationId = (await db.insertInto('reservations').values({
    contact_id: guestId, room_id: roomId, check_in_date: new Date(day(from)), check_out_date: new Date(day(to)),
    status: 'CHECKED_IN', source: 'DIRECT', folio_total_amount: (to - from) * NIGHTLY,
    created_by: userId, updated_by: userId,
  }).returning('id').executeTakeFirstOrThrow()).id;
  reservationIds.push(reservationId);
  await db.updateTable('rooms').set({ status: 'OCCUPIED' }).where('id', '=', roomId).execute();
  const occupancyId = (await db.insertInto('occupancy').values({
    reservation_id: reservationId, room_id: roomId, status: 'CHECKED_IN', checked_in_at: new Date(`${day(from)}T12:00:00Z`),
    created_by: userId, updated_by: userId,
  }).returning('id').executeTakeFirstOrThrow()).id;
  return { reservationId, occupancyId };
}

async function views(roomId: string, from: number, to: number) {
  const range = { checkIn: new Date(day(from)), checkOut: new Date(day(to)) };
  const search = await new AvailabilityRepository(db).findRoomSignals(range, { minCapacity: 0, propertyId: propId }, { page: 1, limit: 100 }, true);
  return { search: search.some((s) => s.id === roomId), book: await repo.checkAvailability(roomId, range.checkIn, range.checkOut) };
}
const stay = (id: string) =>
  db.selectFrom('reservations').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

beforeAll(async () => {
  releaseUnitType = await lockUnitType('STANDARD');
  const role = await db.selectFrom('roles').select('id').limit(1).executeTakeFirstOrThrow();
  userId = (await db.insertInto('users').values({ role_id: role.id, name: 'RV', email: `rv-${uniq}@t.local`, password_hash: 'x' }).returning('id').executeTakeFirstOrThrow()).id;
  propId = (await db.insertInto('properties').values({ name: `RV_${uniq}` }).returning('id').executeTakeFirstOrThrow()).id;
  bldId = (await db.insertInto('buildings').values({ property_id: propId, name: `RVB_${uniq}` }).returning('id').executeTakeFirstOrThrow()).id;
  planId = (await db.insertInto('rate_plans').values({
    unit_type: 'STANDARD', name: `RV ${uniq}`, nightly_rate: NIGHTLY, weekly_rate: NIGHTLY * 7, monthly_rate: NIGHTLY * 30,
    max_guests: 2, deposit_pct: 50, tax_rate_bps: 0, created_by: userId, updated_by: userId,
  }).returning('id').executeTakeFirstOrThrow()).id;
  guestId = (await db.insertInto('contacts').values({ name: 'Overstayer', created_by: userId, updated_by: userId }).returning('id').executeTakeFirstOrThrow()).id;
});

afterAll(async () => {
  try {
    await db.deleteFrom('maintenance_work_orders').where('room_id', 'in', roomIds).execute();
    await db.deleteFrom('housekeeping_tasks').where('room_id', 'in', roomIds).execute();
    await db.deleteFrom('occupancy').where('reservation_id', 'in', reservationIds).execute();
    await db.deleteFrom('revenue_recognition').where('reservation_id', 'in', reservationIds).execute();
    await db.deleteFrom('invoices').where('reservation_id', 'in', reservationIds).execute();
    await db.deleteFrom('reservations').where('id', 'in', reservationIds).execute();
    await db.deleteFrom('audit_logs').where('user_id', '=', userId).execute();
    await db.deleteFrom('rate_plans').where('id', '=', planId).execute();
    await db.deleteFrom('rooms').where('id', 'in', roomIds).execute();
    await db.deleteFrom('contacts').where('id', '=', guestId).execute();
    await db.deleteFrom('buildings').where('id', '=', bldId).execute();
    await db.deleteFrom('properties').where('id', '=', propId).execute();
    await db.deleteFrom('users').where('id', '=', userId).execute();
  } finally {
    await releaseUnitType();
  }
});

describe('a guest still in the unit past their leaving day', () => {
  it('blocks tonight for search and booking alike, but not next month', async () => {
    const room = await unit('A');
    await inHouse(room.id, -3, -1);
    expect(await views(room.id, 0, 1)).toEqual({ search: false, book: false });
    expect(await views(room.id, 30, 32)).toEqual({ search: true, book: true });
    await expect(
      service.createReservation({ contact_id: guestId, room_id: room.id, check_in_date: new Date(day(0)), check_out_date: new Date(day(1)), source: 'WALK_IN' } as never, meta())
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('a guest due out TODAY leaves tonight for sale — same-day turnover', async () => {
    const room = await unit('B');
    await inHouse(room.id, -2, 0);
    expect(await views(room.id, 0, 1)).toEqual({ search: true, book: true });
  });

  it('can still have their own stay extended', async () => {
    const room = await unit('C');
    const { reservationId } = await inHouse(room.id, -3, -1);
    await service.modifyReservation(reservationId, { check_out_date: new Date(day(2)) } as never, meta());
    expect((await stay(reservationId)).folio_total_amount).toBe(5 * NIGHTLY);
  });

  it('is published to Booking.com as busy tonight', async () => {
    const room = await unit('D');
    await inHouse(room.id, -3, -1);
    const { ics } = await feeds.buildUnitFeed(room.ical_token);
    expect(ics).toContain(`UID:in-house-${room.id}@lsp.lifestyle`);
    expect(ics).toContain(`DTSTART;VALUE=DATE:${ymd(0)}\r\nDTEND;VALUE=DATE:${ymd(1)}`);
  });
});

describe('closed units reach Booking.com', () => {
  it('publishes an out-of-service unit as busy, and frees it when it reopens', async () => {
    const room = await unit('E');
    expect((await feeds.buildUnitFeed(room.ical_token)).ics).not.toContain('BEGIN:VEVENT');
    await db.updateTable('rooms').set({ status: 'OUT_OF_SERVICE' }).where('id', '=', room.id).execute();
    const { ics } = await feeds.buildUnitFeed(room.ical_token);
    expect(ics).toContain(`UID:closed-${room.id}@lsp.lifestyle`);
    expect(ics).toContain(`DTSTART;VALUE=DATE:${ymd(0)}`);
    await db.updateTable('rooms').set({ status: 'AVAILABLE' }).where('id', '=', room.id).execute();
    expect((await feeds.buildUnitFeed(room.ical_token)).ics).not.toContain('BEGIN:VEVENT');
  });

  it('publishes a dated serious repair for its own nights, without saying what it is', async () => {
    const room = await unit('F');
    await db.insertInto('maintenance_work_orders').values({
      room_id: room.id, title: 'Burst geyser', priority: 'CRITICAL', status: 'OPEN', reported_by: userId,
      blocks_from: day(5), blocks_to: day(8),
    } as never).execute();
    const { ics } = await feeds.buildUnitFeed(room.ical_token);
    expect(ics).toContain(`DTSTART;VALUE=DATE:${ymd(5)}\r\nDTEND;VALUE=DATE:${ymd(8)}`);
    expect(ics).not.toContain('geyser');
  });
});

describe('free units for a new booking', () => {
  const free = async (from: number, to: number) => {
    const r = await service.freeUnits({ check_in_date: day(from), check_out_date: day(to) }, propId);
    return { ...r, codes: r.units.map((u) => u.code) };
  };

  it('offers what can be booked, with the price the booking will really have', async () => {
    const room = await unit('K');
    const { nights, units, codes } = await free(40, 43);
    expect(nights).toBe(3);
    expect(codes).toContain(`RV-K-${uniq}`);
    const quoted = units.find((u) => u.id === room.id)!.total_amount;

    const booked = await service.createReservation({ contact_id: guestId, room_id: room.id, check_in_date: new Date(day(40)), check_out_date: new Date(day(43)), source: 'WALK_IN' } as never, meta());
    reservationIds.push(booked.id);
    expect((await service.getFolio(booked.id)).total_amount).toBe(quoted);
    expect((await free(42, 44)).codes).not.toContain(`RV-K-${uniq}`);
    expect((await free(43, 44)).codes).toContain(`RV-K-${uniq}`); // same-day turnover
  });

  it('stays inside the property, and refuses a start in the past', async () => {
    const elsewhere = await service.freeUnits({ check_in_date: day(40), check_out_date: day(41) }, randomUUID());
    expect(elsewhere.units).toEqual([]);
    await expect(free(-1, 1)).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('checking out asks about nights and money', () => {
  it('asks about extra nights, then bills them on the booking', async () => {
    const room = await unit('G');
    const { reservationId, occupancyId } = await inHouse(room.id, -4, -2);
    expect(await checkins.previewCheckOut(occupancyId)).toMatchObject({
      nights_over: 2, nights_unused: 0, outstanding: 2 * NIGHTLY, extra_amount: 2 * NIGHTLY,
      outstanding_with_extra: 4 * NIGHTLY, extra_problem: null,
    });
    await expect(checkins.checkOut(occupancyId, {}, meta())).rejects.toMatchObject({ statusCode: 409, error: 'Checkout Question' });
    await expect(checkins.checkOut(occupancyId, { extra_nights: 'CHARGE' }, meta())).rejects.toMatchObject({ error: 'Checkout Question' });
    // A question changes nothing: the guest is still in, the price is still the old one.
    expect(await stay(reservationId)).toMatchObject({ status: 'CHECKED_IN', folio_total_amount: 2 * NIGHTLY });

    await checkins.checkOut(occupancyId, { extra_nights: 'CHARGE', confirm_unpaid: true }, meta());
    const after = await stay(reservationId);
    expect(after).toMatchObject({ status: 'CHECKED_OUT', folio_total_amount: 4 * NIGHTLY });
    expect(after.check_out_date.toISOString().slice(0, 10)).toBe(day(0));
    expect((await service.getFolio(reservationId)).outstanding_amount).toBe(4 * NIGHTLY);
  });

  it('lets extra nights go when staff say so, and records that they did', async () => {
    const room = await unit('H');
    const { reservationId, occupancyId } = await inHouse(room.id, -3, -1);
    await checkins.checkOut(occupancyId, { extra_nights: 'WAIVE', confirm_unpaid: true }, meta());
    expect((await stay(reservationId)).folio_total_amount).toBe(2 * NIGHTLY);
    const audit = await db.selectFrom('audit_logs').select('diff').where('entity', '=', 'occupancy').where('entity_id', '=', occupancyId).executeTakeFirstOrThrow();
    expect(audit.diff).toMatchObject({ extra_nights: 1, extra_nights_answer: 'WAIVE', left_owing: 2 * NIGHTLY });
  });

  it('can’t bill nights another booking is on, but still lets the guest leave', async () => {
    const room = await unit('I');
    const { occupancyId } = await inHouse(room.id, -3, -1);
    reservationIds.push((await db.insertInto('reservations').values({
      contact_id: guestId, room_id: room.id, check_in_date: new Date(day(-1)), check_out_date: new Date(day(2)),
      status: 'CONFIRMED', source: 'DIRECT', created_by: userId, updated_by: userId,
    }).returning('id').executeTakeFirstOrThrow()).id);
    expect((await checkins.previewCheckOut(occupancyId)).extra_problem).toMatch(/another booking/);
    await expect(checkins.checkOut(occupancyId, { extra_nights: 'CHARGE', confirm_unpaid: true }, meta())).rejects.toMatchObject({ statusCode: 409 });
    expect((await checkins.checkOut(occupancyId, { extra_nights: 'WAIVE', confirm_unpaid: true }, meta())).status).toBe('CHECKED_OUT');
  });

  it('says how many booked nights go unused when a guest leaves early', async () => {
    const room = await unit('J');
    const { occupancyId } = await inHouse(room.id, -1, 4);
    expect(await checkins.previewCheckOut(occupancyId)).toMatchObject({ nights_over: 0, nights_unused: 4 });
  });
});
