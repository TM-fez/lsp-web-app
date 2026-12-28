/**
 * (091) The parts of the plan that let the app look after itself, through the real API with real
 * logins: past stays, the night check, extras, prices, write-offs, cash and two-step login.
 *
 * In the e2e run on purpose: the night check works on the WHOLE database, so it must not run
 * beside other suites (this config runs one file at a time).
 *
 *   DATABASE_URL=... npx vitest run --config vitest.e2e.config.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { sql } from 'kysely';
import { app } from '../../src/app.js';
import { db, pool } from '../../src/config/db.js';
import { todayInPropertyTZ } from '../../src/core/time.js';
import { createNightCheckSweeper, findProblems, runNightCheck } from '../../src/modules/stays/nightCheck.js';
import { codeAt, stepOf } from '../../src/modules/auth/totp.js';

const uniq = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const NIGHT = 50_000;
const PASSWORD = 'Stays@Test1!';
type Role = 'admin' | 'operations' | 'reception' | 'housekeeping' | 'accounts';
const tokens = {} as Record<Role, string>;
const users = {} as Record<Role, string>;
let propertyId: string, otherProperty: string, guestId: string, buildingId: string;
let unitNo = 0;

const today = todayInPropertyTZ();
const day = (offset: number, from = today) => new Date(Date.parse(`${from}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

const call = (role: Role, method: 'get' | 'post' | 'patch', path: string, body?: object, property = propertyId) => {
  const r = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${tokens[role]}`).set('X-Property-Id', property);
  return body ? r.send(body) : r;
};

async function unit(): Promise<string> {
  unitNo += 1;
  return (await db.insertInto('rooms').values({
    name: `Unit ${unitNo}`, code: `SR${unitNo}-${uniq}`, type: 'CUSTOM', capacity: 2, building_id: buildingId,
    created_by: users.admin, updated_by: users.admin,
  }).returning('id').executeTakeFirstOrThrow()).id;
}

async function booking(from: number, to: number, over: Record<string, unknown> = {}): Promise<{ id: string; room: string }> {
  const room = (over.room_id as string) ?? (await unit());
  const row = await db.insertInto('reservations').values({
    contact_id: guestId, room_id: room, check_in_date: new Date(day(from)), check_out_date: new Date(day(to)),
    status: 'CONFIRMED', source: 'DIRECT', folio_total_amount: (to - from) * NIGHT, folio_currency: 'BWP',
    created_by: users.admin, updated_by: users.admin, ...over,
  } as never).returning('id').executeTakeFirstOrThrow();
  return { id: row.id, room };
}
const inHouse = async (from: number, to: number) => {
  const b = await booking(from, to, { status: 'CHECKED_IN' });
  await db.updateTable('rooms').set({ status: 'OCCUPIED' }).where('id', '=', b.room).execute();
  await db.insertInto('occupancy').values({
    reservation_id: b.id, room_id: b.room, status: 'CHECKED_IN', checked_in_at: new Date(`${day(from)}T12:00:00Z`),
    created_by: users.admin, updated_by: users.admin,
  }).execute();
  return b;
};
const row = (id: string) => db.selectFrom('reservations').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const openInvoices = async (id: string) =>
  (await db.selectFrom('invoices').select('total_amount').where('reservation_id', '=', id).where('kind', '<>', 'REFUND')
    .where('status', 'in', ['ISSUED', 'PARTIALLY_PAID']).where('deleted_at', 'is', null).execute()).map((i) => i.total_amount);
const folio = async (id: string) => (await call('admin', 'get', `/reservations/${id}/folio`)).body;

beforeAll(async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  propertyId = (await db.insertInto('properties').values({ name: `Stays ${uniq}` }).returning('id').executeTakeFirstOrThrow()).id;
  otherProperty = (await db.insertInto('properties').values({ name: `Other ${uniq}` }).returning('id').executeTakeFirstOrThrow()).id;
  for (const role of ['admin', 'operations', 'reception', 'housekeeping', 'accounts'] as Role[]) {
    const r = await db.selectFrom('roles').select('id').where('name', '=', role as never).executeTakeFirstOrThrow();
    const email = `${role}-${uniq}@stays.test`;
    users[role] = (await db.insertInto('users').values({ role_id: r.id, name: `${role} person`, email, password_hash: hash }).returning('id').executeTakeFirstOrThrow()).id;
    if (role !== 'admin') await db.insertInto('user_properties').values({ user_id: users[role], property_id: propertyId } as never).execute();
    const login = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
    expect(login.status).toBe(200);
    tokens[role] = login.body.accessToken;
  }
  buildingId = (await db.insertInto('buildings').values({ property_id: propertyId, name: `SB ${uniq}` }).returning('id').executeTakeFirstOrThrow()).id;
  await db.updateTable('rate_plans').set({ active: false }).where('unit_type', '=', 'CUSTOM').execute();
  await db.insertInto('rate_plans').values({
    unit_type: 'CUSTOM', name: `Stays ${uniq}`, nightly_rate: NIGHT, weekly_rate: NIGHT * 7, monthly_rate: NIGHT * 30,
    max_guests: 2, deposit_pct: 50, tax_rate_bps: 0, created_by: users.admin, updated_by: users.admin,
  }).execute();
  guestId = (await db.insertInto('contacts').values({ name: 'Past Guest', created_by: users.admin, updated_by: users.admin }).returning('id').executeTakeFirstOrThrow()).id;
  await sql`UPDATE app_settings SET night_check_from = ${day(-60)}::date`.execute(db);
});

afterAll(async () => {
  await db.updateTable('rate_plans').set({ active: false }).where('unit_type', '=', 'CUSTOM').execute();
  await db.updateTable('app_settings').set({ discount_limit_pct: null }).execute();
  await pool.end();
});

describe('a stay nobody recorded', () => {
  it('becomes the finished stay it was, still owing what it owed, without touching the unit today', async () => {
    const b = await booking(-5, -2);
    await db.updateTable('rooms').set({ status: 'OCCUPIED', housekeeping_status: 'READY' }).where('id', '=', b.room).execute();

    const list = await call('reception', 'get', '/stays/needs-answer');
    expect(list.body.data.find((r: { id: string }) => r.id === b.id)).toMatchObject({ question: 'PAST_STAY', days_late: 5, paid_amount: 0, folio_total_amount: 3 * NIGHT });

    const res = await call('reception', 'post', `/stays/${b.id}/stayed`, {});
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CHECKED_OUT');
    expect(await openInvoices(b.id)).toEqual([3 * NIGHT]);
    const occ = await db.selectFrom('occupancy').selectAll().where('reservation_id', '=', b.id).executeTakeFirstOrThrow();
    expect(occ).toMatchObject({ status: 'CHECKED_OUT' });
    expect(todayInPropertyTZ(occ.checked_in_at)).toBe(day(-5));
    const room = await db.selectFrom('rooms').select(['status', 'housekeeping_status']).where('id', '=', b.room).executeTakeFirstOrThrow();
    expect(room).toEqual({ status: 'OCCUPIED', housekeeping_status: 'READY' });
    await db.updateTable('rooms').set({ status: 'AVAILABLE' }).where('id', '=', b.room).execute();
    expect((await call('reception', 'post', `/stays/${b.id}/stayed`, {})).status).toBe(409);
  });

  it('follows the days they really stayed, and the price follows the days', async () => {
    const b = await booking(-6, -2);
    const res = await call('reception', 'post', `/stays/${b.id}/stayed`, { check_out_date: day(-4) });
    expect(res.status).toBe(200);
    expect((await row(b.id)).folio_total_amount).toBe(2 * NIGHT);
    expect(await openInvoices(b.id)).toEqual([2 * NIGHT]);
  });

  it('moves to Past stays by itself on its leaving day, answered or not', async () => {
    const over = await booking(-5, 0);
    const running = await booking(-1, 2);
    const staying = await inHouse(-3, -1); // overdue, but still in the unit: not past
    const none = await booking(-9, -7, { status: 'NO_SHOW' });
    const ids = async (query: string) => {
      const res = await call('reception', 'get', `/reservations?limit=100&${query}`);
      expect(res.status).toBe(200);
      return (res.body.data as { id: string }[]).map((r) => r.id);
    };
    const past = await ids('stage=past');
    expect(past).toContain(over.id);
    for (const b of [running, staying, none]) expect(past).not.toContain(b.id);
    const live = await ids('stage=current&status=CONFIRMED');
    expect(live).toContain(running.id);
    expect(live).not.toContain(over.id);

    await call('reception', 'post', `/stays/${over.id}/stayed`, {});
    expect(await ids('stage=past')).toContain(over.id);
    expect((await call('reception', 'get', '/reservations?stage=nonsense')).status).toBe(400);
  });

  it('is refused while the stay is still going on', async () => {
    const b = await booking(-1, 2);
    expect((await call('reception', 'post', `/stays/${b.id}/stayed`, {})).status).toBe(400);
  });

  it('can be typed in from nothing — but never two guests in one unit on one night', async () => {
    const room = await unit();
    const body = { contact_id: guestId, room_id: room, check_in_date: day(-10), check_out_date: day(-7) };
    const first = await call('reception', 'post', '/stays/past', body);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ status: 'CHECKED_OUT', folio_total_amount: 3 * NIGHT });
    expect(await openInvoices(first.body.id)).toEqual([3 * NIGHT]);

    const clash = await call('reception', 'post', '/stays/past', { ...body, check_in_date: day(-8), check_out_date: day(-6) });
    expect(clash.status).toBe(409);
    expect(clash.body.message).toMatch(/already recorded/);
    // The day one leaves is the day the next arrives.
    expect((await call('reception', 'post', '/stays/past', { ...body, check_in_date: day(-7), check_out_date: day(-6) })).status).toBe(201);
    expect((await call('reception', 'post', '/stays/past', { ...body, check_in_date: day(-2), check_out_date: day(1) })).status).toBe(400);
  });

  it('two people recording the same nights at once: one wins', async () => {
    const room = await unit();
    const body = (guest_count: number) => ({ contact_id: guestId, room_id: room, check_in_date: day(-20), check_out_date: day(-18), guest_count });
    const both = await Promise.all([call('reception', 'post', '/stays/past', body(1)), call('operations', 'post', '/stays/past', body(2))]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  });
});

describe('they never came', () => {
  it('works for an unconfirmed booking too, and can be undone with its bill', async () => {
    const b = await booking(-2, 3, { status: 'PENDING' });
    await call('reception', 'post', `/stays/${b.id}/charges`, { kind: 'LAUNDRY', amount: 5_000 });
    expect((await call('reception', 'post', `/reservations/${b.id}/no-show`, {})).status).toBe(200);
    expect(await openInvoices(b.id)).toEqual([]);
    expect((await call('reception', 'get', `/stays/${b.id}/bill`)).body.undo).toMatchObject({ allowed: true, until: day(7) });

    const back = await call('reception', 'post', `/stays/${b.id}/undo`, {});
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ status: 'PENDING', closed_how: null });
    expect(await openInvoices(b.id)).toEqual([5 * NIGHT + 5_000]);
  });

  it('cannot be undone once somebody else has the nights', async () => {
    const b = await booking(-2, 3);
    await call('reception', 'post', `/reservations/${b.id}/no-show`, {});
    await booking(0, 2, { room_id: b.room });
    const res = await call('operations', 'post', `/stays/${b.id}/undo`, {});
    expect(res.status).toBe(409);
    expect((await row(b.id)).status).toBe('NO_SHOW');
  });

  it('after a week only a manager may undo it', async () => {
    const b = await booking(-20, -17);
    await call('reception', 'post', `/stays/${b.id}/stayed`, {});
    await db.updateTable('reservations').set({ closed_at: new Date(Date.now() - 8 * 86_400_000) }).where('id', '=', b.id).execute();
    expect((await call('reception', 'post', `/stays/${b.id}/undo`, {})).status).toBe(403);
    expect((await call('operations', 'post', `/stays/${b.id}/undo`, {})).body.status).toBe('CONFIRMED');
    expect(await db.selectFrom('occupancy').select('id').where('reservation_id', '=', b.id).where('deleted_at', 'is', null).execute()).toEqual([]);
  });
});

describe('one answer for several old bookings', () => {
  type Row = { id: string; left_out: string | null; owed_amount: number };
  const answer = async (ids: string[], what: 'STAYED' | 'NO_SHOW', over: object = {}, role: Role = 'reception') =>
    (await call(role, 'post', '/stays/answer-many', { ids, answer: what, ...over })).body.data as Row[];
  const preview = async (ids: string[], what: 'STAYED' | 'NO_SHOW') =>
    (await call('reception', 'get', `/stays/answer-preview?answer=${what}&ids=${ids.join(',')}`)).body.data as Row[];
  const pay = (id: string, amount: number) => call('admin', 'post', `/reservations/${id}/mark-paid`, { method: 'EFT', amount });

  it('records every stay that can be, says what is owed first, and leaves the rest alone', async () => {
    const owing = await booking(-30, -27);
    const paid = await booking(-30, -28, { status: 'PENDING' });
    expect((await pay(paid.id, 2 * NIGHT)).status).toBe(200);
    const clash = await booking(-30, -28);
    await booking(-29, -27, { room_id: clash.room, status: 'CHECKED_OUT' });
    const going = await booking(-1, 3);
    const ids = [owing.id, paid.id, clash.id, going.id];

    const before = await preview(ids, 'STAYED');
    expect(before.map((r) => r.owed_amount)).toEqual([3 * NIGHT, 0, 0, 0]);
    expect(before.map((r) => r.left_out)).toEqual([
      null, null, expect.stringMatching(/already recorded in this unit/), expect.stringMatching(/isn’t over/),
    ]);
    expect((await row(owing.id)).status).toBe('CONFIRMED'); // looking changes nothing

    // Owing is a question first, and the server asks it too.
    expect((await answer([owing.id], 'STAYED'))[0]!.left_out).toMatch(/still owed/);
    expect((await row(owing.id)).status).toBe('CONFIRMED');

    const done = await answer(ids, 'STAYED', { confirm_unpaid: true });
    expect(done.map((r) => r.left_out === null)).toEqual([true, true, false, false]);
    expect(await Promise.all(ids.map(async (id) => (await row(id)).status))).toEqual(['CHECKED_OUT', 'CHECKED_OUT', 'CONFIRMED', 'CONFIRMED']);
    expect(await openInvoices(owing.id)).toEqual([3 * NIGHT]);
    expect(await openInvoices(paid.id)).toEqual([]);

    // Pressed twice: nothing more happens.
    expect((await answer([owing.id], 'STAYED', { confirm_unpaid: true }))[0]!.left_out).toMatch(/already answered/);
    expect(await db.selectFrom('occupancy').select('id').where('reservation_id', '=', owing.id).execute()).toHaveLength(1);
  });

  it('never closes a paid or Booking.com booking as “never came” with the others', async () => {
    const unpaid = await booking(-30, -27);
    const paid = await booking(-30, -27);
    await pay(paid.id, 10_000);
    const ota = await booking(-30, -27, { source: 'BOOKING_COM' });
    const missed = await booking(-1, 3);
    const dueToday = await booking(0, 3);
    const ids = [unpaid.id, paid.id, ota.id, missed.id, dueToday.id];
    expect((await preview(ids, 'NO_SHOW')).map((r) => r.left_out)).toEqual([
      null, expect.stringMatching(/100.* was paid/), expect.stringMatching(/Booking\.com/), null, expect.stringMatching(/isn’t due/),
    ]);
    await answer(ids, 'NO_SHOW');
    expect(await Promise.all(ids.map(async (id) => (await row(id)).status))).toEqual(['NO_SHOW', 'CONFIRMED', 'CONFIRMED', 'NO_SHOW', 'CONFIRMED']);
  });

  it('leaves a stay with no price for a person', async () => {
    const plans = await db.updateTable('rate_plans').set({ active: false }).where('unit_type', '=', 'CUSTOM').where('active', '=', true).returning('id').execute();
    const b = await booking(-30, -27, { folio_total_amount: null });
    try {
      expect((await answer([b.id], 'STAYED', { confirm_unpaid: true }))[0]!.left_out).toMatch(/no price/);
      expect((await row(b.id)).status).toBe('CONFIRMED');
    } finally {
      await db.updateTable('rate_plans').set({ active: true }).where('id', 'in', plans.map((p) => p.id)).execute();
    }
  });

  it('undoes the whole press, each booking back as it was, and can be answered again at once', async () => {
    const a = await booking(-30, -27);
    const b = await booking(-30, -27, { status: 'PENDING' });
    const ids = [a.id, b.id];
    const statuses = () => Promise.all(ids.map(async (id) => (await row(id)).status));
    for (const what of ['STAYED', 'NO_SHOW', 'STAYED'] as const) {
      await answer(ids, what, { confirm_unpaid: true });
      expect(await statuses()).toEqual(what === 'STAYED' ? ['CHECKED_OUT', 'CHECKED_OUT'] : ['NO_SHOW', 'NO_SHOW']);
      const undone = await call('reception', 'post', '/stays/undo-many', { ids });
      expect(undone.body.data.map((r: Row) => r.left_out)).toEqual([null, null]);
      expect(await statuses()).toEqual(['CONFIRMED', 'PENDING']);
    }
    expect(await openInvoices(a.id)).toEqual([3 * NIGHT]);
  });

  it('two people pressing at once: each booking is answered once', async () => {
    const all = await Promise.all([booking(-30, -27), booking(-30, -27), booking(-30, -27)]);
    const ids = all.map((b) => b.id);
    const [x, y] = await Promise.all([answer(ids, 'STAYED', { confirm_unpaid: true }), answer([...ids].reverse(), 'NO_SHOW', {}, 'operations')]);
    for (const id of ids) {
      expect([...x, ...y].filter((r) => r.id === id && r.left_out === null)).toHaveLength(1);
    }
  });

  it('is only for this property, for people who may edit bookings, and up to 40 at a time', async () => {
    const b = await booking(-30, -27);
    const body = { ids: [b.id], answer: 'NO_SHOW' };
    expect((await call('admin', 'post', '/stays/answer-many', body, otherProperty)).body.data[0].left_out).toMatch(/could not be found/);
    expect((await call('housekeeping', 'post', '/stays/answer-many', body)).status).toBe(403);
    expect((await call('housekeeping', 'post', '/stays/undo-many', { ids: [b.id] })).status).toBe(403);
    expect((await call('reception', 'post', '/stays/answer-many', { ...body, ids: [] })).status).toBe(400);
    expect((await call('reception', 'post', '/stays/answer-many', { ...body, ids: Array.from({ length: 41 }, () => crypto.randomUUID()) })).status).toBe(400);
    expect((await row(b.id)).status).toBe('CONFIRMED');
  });
});

describe('extras, prices and write-offs', () => {
  it('adds a charge to the one open invoice, and waiving it takes it off again', async () => {
    const b = await inHouse(-1, 2);
    const seen = await call('housekeeping', 'get', `/stays/unit/${b.room}`);
    expect(seen.body.data).toMatchObject({ reservation_id: b.id, in_house: true });
    expect(JSON.stringify(seen.body)).not.toMatch(/amount/);

    const charge = await call('housekeeping', 'post', `/stays/${b.id}/charges`, { kind: 'DAMAGE', amount: 20_000, description: 'Broken lamp' });
    expect(charge.status).toBe(201);
    expect(await openInvoices(b.id)).toEqual([3 * NIGHT + 20_000]);
    expect(await folio(b.id)).toMatchObject({ total_amount: 3 * NIGHT + 20_000, outstanding_amount: 3 * NIGHT + 20_000 });

    expect((await call('reception', 'post', `/stays/charges/${charge.body.id}/waive`, { reason: 'no' })).status).toBe(403);
    const waived = await Promise.all([1, 2].map(() => call('operations', 'post', `/stays/charges/${charge.body.id}/waive`, { reason: 'It was already broken' })));
    expect(waived.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await openInvoices(b.id)).toEqual([3 * NIGHT]);
    expect((await call('reception', 'get', `/stays/${b.id}/bill`)).body.charges).toMatchObject([{ amount: 20_000, waive_reason: 'It was already broken' }]);
  });

  it('two different charges at the same moment are both on the bill', async () => {
    const b = await inHouse(-1, 1);
    await Promise.all([5_000, 7_000].map((amount) => call('housekeeping', 'post', `/stays/${b.id}/charges`, { kind: 'LAUNDRY', amount })));
    expect(await openInvoices(b.id)).toEqual([2 * NIGHT + 12_000]);
  });

  it('moving an unpaid booking re-prices the nights and keeps the extras', async () => {
    const b = await booking(5, 7, { status: 'PENDING' });
    await call('reception', 'post', `/stays/${b.id}/charges`, { kind: 'LAUNDRY', amount: 5_000 });
    const preview = await call('reception', 'get', `/reservations/${b.id}/move-preview?check_out_date=${day(8)}`);
    expect(preview.body.new_total).toBe(3 * NIGHT + 5_000);
    expect((await call('reception', 'patch', `/reservations/${b.id}`, { check_out_date: day(8) })).status).toBe(200);
    expect((await row(b.id)).folio_total_amount).toBe(3 * NIGHT + 5_000);
  });

  it('a manager’s own price sticks when the dates move, and blocks a discount on top', async () => {
    const b = await booking(10, 12, { status: 'PENDING' });
    expect((await call('reception', 'post', `/stays/${b.id}/price`, { nightly_amount: 40_000, reason: 'friend' })).status).toBe(403);
    expect((await call('operations', 'post', `/stays/${b.id}/price`, { nightly_amount: 40_000, reason: 'Corporate rate' })).status).toBe(200);
    expect(await openInvoices(b.id)).toEqual([80_000]);
    await call('reception', 'patch', `/reservations/${b.id}`, { check_out_date: day(13) });
    expect((await row(b.id)).folio_total_amount).toBe(80_000 + NIGHT);
    expect((await call('admin', 'post', `/reservations/${b.id}/discount`, { discount_type: 'PERCENT', discount_value: 10 })).status).toBe(409);
  });

  it('only an admin writes off a debt, never more than is owed', async () => {
    const b = await booking(-5, -2);
    await call('reception', 'post', `/stays/${b.id}/stayed`, {});
    expect((await call('operations', 'post', `/stays/${b.id}/write-off`, { amount: 1000, reason: 'x' })).status).toBe(403);
    expect((await call('admin', 'post', `/stays/${b.id}/write-off`, { amount: 3 * NIGHT + 1, reason: 'Left the country' })).status).toBe(400);
    expect((await call('admin', 'post', `/stays/${b.id}/write-off`, { amount: 3 * NIGHT, reason: 'Left the country' })).status).toBe(200);
    expect(await openInvoices(b.id)).toEqual([]);

    const seen = await call('accounts', 'get', '/stays/overrides?limit=100');
    expect(seen.body.data.map((r: { kind: string }) => r.kind)).toEqual(expect.arrayContaining(['WRITE_OFF', 'PRICE', 'WAIVED']));
    expect(seen.body.data.find((r: { kind: string }) => r.kind === 'WRITE_OFF')).toMatchObject({ amount: 3 * NIGHT, reason: 'Left the country', by_name: 'admin person' });
  });

  it('reception gives a discount up to the owner’s limit, and asks beyond it', async () => {
    await call('admin', 'patch', '/settings', { discount_limit_pct: 10 });
    const discount = async (discount_type: string, discount_value: number) => {
      const b = await booking(20, 22, { status: 'PENDING' });
      const r = await call('reception', 'post', `/reservations/${b.id}/discount`, { discount_type, discount_value });
      expect(r.status).toBe(200);
      return !!r.body.discount_approved_at;
    };
    expect(await discount('PERCENT', 10)).toBe(true);
    expect(await discount('PERCENT', 11)).toBe(false);
    expect(await discount('FIXED', 10_000)).toBe(true); // exactly 10% of 100,000
    expect(await discount('FIXED', 12_000)).toBe(false);
  });

  it('another property’s booking does not exist', async () => {
    const b = await inHouse(-1, 1);
    for (const path of [`/stays/${b.id}/bill`, `/stays/unit/${b.room}`]) {
      expect((await call('admin', 'get', path, undefined, otherProperty)).status).toBe(404);
    }
    expect((await call('admin', 'post', `/stays/${b.id}/charges`, { kind: 'LAUNDRY', amount: 1 }, otherProperty)).status).toBe(404);
    expect((await call('admin', 'post', '/cash', { reservation_id: b.id, amount: 100 }, otherProperty)).status).toBe(404);
  });
});

describe('cash', () => {
  it('goes from the cleaner’s hand to accounts to the bank, and is counted by someone else', async () => {
    const b = await inHouse(-1, 2);
    const took = await call('housekeeping', 'post', '/cash', { reservation_id: b.id, amount: 30_000 });
    expect(took.status).toBe(201);
    expect(await folio(b.id)).toMatchObject({ paid_amount: 30_000 });
    // A cleaner sees their own cash, not the payments list and not anybody else's.
    expect((await call('housekeeping', 'get', '/cash')).body).toMatchObject({ in_hand: [{ amount: 30_000 }], to_bank: [], banked: [] });
    expect((await call('housekeeping', 'get', '/payments')).status).toBe(403);
    // The same cash through the ordinary "take payment" is tracked too; a card is not.
    await call('reception', 'post', `/reservations/${b.id}/mark-paid`, { method: 'CASH', amount: 10_000 });
    await call('reception', 'post', `/reservations/${b.id}/mark-paid`, { method: 'CARD', amount: 10_000 });
    const board = (await call('accounts', 'get', '/cash')).body;
    expect(board.in_hand.map((h: { amount: number }) => h.amount).sort()).toEqual([10_000, 30_000]);

    const hand = (counted_amount: number, difference_reason?: string, expected_amount = 30_000) =>
      ({ from_user_id: users.housekeeping, expected_amount, counted_amount, difference_reason });
    expect((await call('reception', 'post', '/cash/received', hand(30_000))).status).toBe(403);
    expect((await call('accounts', 'post', '/cash/received', hand(29_000))).status).toBe(400);
    expect((await call('accounts', 'post', '/cash/received', hand(20_000, undefined, 20_000))).status).toBe(409);
    expect((await call('accounts', 'post', '/cash/received', hand(29_000, 'P10 short'))).status).toBe(201);
    expect((await call('accounts', 'post', '/cash/received', hand(30_000, 'again'))).status).toBe(409);

    const [counted] = (await call('accounts', 'get', '/cash')).body.to_bank;
    expect(counted).toMatchObject({ counted_amount: 29_000, from_name: 'housekeeping person' });
    const slip = { handover_ids: [counted.id], reference: 'FNB-123', deposited_on: today };
    expect((await call('accounts', 'post', '/cash/banked', { ...slip, deposited_on: day(1) })).status).toBe(400);
    expect((await call('accounts', 'post', '/cash/banked', slip)).status).toBe(201);
    expect((await call('accounts', 'post', '/cash/banked', { ...slip, reference: 'FNB-124' })).status).toBe(409);
    expect((await call('accounts', 'get', '/cash')).body).toMatchObject({ to_bank: [], banked: [{ reference: 'FNB-123', amount: 29_000 }] });
    // The bill never changed: a short count is between staff, not the guest's problem.
    expect(await folio(b.id)).toMatchObject({ paid_amount: 50_000 });
  });

  it('nobody counts their own', async () => {
    const b = await inHouse(-1, 2);
    await call('operations', 'post', '/cash', { reservation_id: b.id, amount: 5_000 });
    const res = await call('operations', 'post', '/cash/received', { from_user_id: users.operations, expected_amount: 5_000, counted_amount: 5_000 });
    expect(res.status).toBe(409);
  });
});

describe('the night check', () => {
  const sent: Array<{ to: string[]; type: string; title: string }> = [];
  const notify = { notify: vi.fn(async (t: { userIds: string[] }, p: { type: string; title: string }) => { sent.push({ to: t.userIds, ...p }); return 1; }) };
  const night = (d: string) => { sent.length = 0; return runNightCheck(db, notify as never, d); };

  it('asks, waits two days, then closes only what is safe to close', async () => {
    const unpaid = await booking(-1, 5);
    const paid = await booking(-1, 5);
    await call('reception', 'post', `/reservations/${paid.id}/mark-paid`, { method: 'EFT', amount: 10_000 });
    const ota = await booking(-1, 5, { source: 'BOOKING_COM' });
    const old = await booking(-90, -88);
    const staying = await inHouse(-4, -1);
    const all = [unpaid, paid, ota, old, staying];
    const statuses = async () => Promise.all(all.map(async (b) => (await row(b.id)).status));

    await night(today);
    expect(await statuses()).toEqual(['CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CHECKED_IN']);
    expect(sent.find((s) => s.type === 'night_check.needs_answer' && s.to.includes(users.reception))).toBeTruthy();
    const list = (await call('reception', 'get', '/stays/needs-answer')).body.data;
    const find = (id: string) => list.find((r: { id: string }) => r.id === id);
    expect(find(unpaid.id)).toMatchObject({ question: 'MISSED_ARRIVAL', closes_on: day(2) });
    expect(find(paid.id)).toMatchObject({ paid_amount: 10_000, closes_on: null });
    expect(find(old.id)).toMatchObject({ question: 'PAST_STAY', closes_on: null });
    expect(find(staying.id)).toMatchObject({ question: 'STILL_IN' });

    await night(day(1));
    expect((await statuses())[0]).toBe('CONFIRMED');
    await night(day(2));
    expect(await statuses()).toEqual(['NO_SHOW', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CHECKED_IN']);
    expect((await row(unpaid.id)).closed_how).toBe('NIGHT_CHECK');
    const alert = sent.find((s) => s.type === 'night_check.manager' && s.to.includes(users.operations));
    expect(alert!.title).toMatch(/Nobody has said/);
    expect(alert!.to).not.toContain(users.reception);
    await night(day(2));
    expect(sent.some((s) => s.type === 'night_check.manager' && s.to.includes(users.operations))).toBe(false);

    expect((await call('reception', 'post', `/stays/${unpaid.id}/undo`, {})).body.status).toBe('CONFIRMED');
  });

  it('chases cash held for two days and a long stay’s month', async () => {
    const long = await inHouse(-40, 50);
    await night(day(3));
    expect(sent.filter((s) => s.type === 'reminder.cash_in_hand').map((s) => s.title).join()).toMatch(/reception person still has P\s?100/);
    expect(sent.some((s) => s.type === 'reminder.monthly_payment' && s.to.includes(users.accounts))).toBe(true);
    const bill = (await call('accounts', 'get', `/stays/${long.id}/bill`)).body;
    expect(bill.due_now).toBeGreaterThan(0);
    expect(bill.schedule.reduce((s: number, p: { amount: number }) => s + p.amount, 0)).toBe(90 * NIGHT);
    expect(await openInvoices(long.id)).toHaveLength(0); // a schedule raises no invoices of its own
  });

  it('opens one weekly clean on a long stay, which becomes the full clean if they leave', async () => {
    const long = await inHouse(-10, 30);
    await night(today);
    await night(today);
    const task = await db.selectFrom('housekeeping_tasks').selectAll().where('room_id', '=', long.room).execute();
    expect(task).toMatchObject([{ kind: 'WEEKLY', status: 'OPEN' }]);
    expect((await call('housekeeping', 'post', `/housekeeping/rooms/${long.room}/start`, {})).status).toBe(200);
    const occ = await db.selectFrom('occupancy').select('id').where('reservation_id', '=', long.id).executeTakeFirstOrThrow();
    const out = await call('reception', 'post', `/checkins/${occ.id}/checkout`, { confirm_unpaid: true });
    expect(out.status).toBeLessThan(300);
    expect(await db.selectFrom('housekeeping_tasks').selectAll().where('room_id', '=', long.room).execute()).toMatchObject([{ kind: 'TURNOVER', status: 'OPEN', started_at: null }]);
  });

  it('notices records that disagree', async () => {
    const b = await booking(1, 3, { status: 'CHECKED_IN' });
    const code = `LSP-${b.id.slice(0, 6).toUpperCase()}`;
    expect((await findProblems(db)).join()).toContain(code);
    await db.updateTable('reservations').set({ status: 'CANCELLED' }).where('id', '=', b.id).execute();
    expect((await findProblems(db)).join()).not.toContain(code);
  });

  it('runs once a day, from 00:30 in Gaborone, and catches up after a restart', async () => {
    let now = new Date('2027-03-01T22:10:00Z'); // 00:10 on the 2nd in Gaborone
    const ran: string[] = [];
    const tick = createNightCheckSweeper(db, () => now, async (d) => { ran.push(d); return { asked: 0, closed: 0, weeklyCleans: 0, problems: 0 }; });
    await tick();
    expect(ran).toEqual([]);
    now = new Date('2027-03-01T22:31:00Z');
    await tick();
    await tick();
    now = new Date('2027-03-02T21:59:00Z');
    await tick();
    expect(ran).toEqual(['2027-03-02']);
  });
});

describe('two-step login', () => {
  it('needs the phone’s code after the password, once each, and an admin can let you back in', async () => {
    const email = `reception-${uniq}@stays.test`;
    const login = (code?: string) => request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD, code });
    expect((await call('reception', 'post', '/auth/two-step/start', { password: 'nope' })).status).toBe(400);
    const start = await call('reception', 'post', '/auth/two-step/start', { password: PASSWORD });
    expect(start.body.otpauth_url).toContain(`secret=${start.body.secret}`);
    expect((await login()).body.accessToken).toBeTruthy(); // half-finished set-up never locks anyone out

    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const bits = [...(start.body.secret as string)].map((c) => A.indexOf(c).toString(2).padStart(5, '0')).join('');
    const secret = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
    const step = stepOf();
    const on = await call('reception', 'post', '/auth/two-step/confirm', { code: codeAt(secret, step - 1) });
    expect(on.body.backup_codes).toHaveLength(8);

    const asked = await login();
    expect(asked.body).toEqual({ two_step_required: true });
    expect(asked.headers['set-cookie']).toBeUndefined();
    expect((await login(codeAt(secret, step - 1))).status).toBe(401); // already used
    expect((await login(codeAt(secret, step))).body.accessToken).toBeTruthy();
    expect((await login(on.body.backup_codes[0])).body.accessToken).toBeTruthy();
    expect((await login(on.body.backup_codes[0])).status).toBe(401);
    expect((await call('reception', 'get', '/auth/two-step')).body).toEqual({ enabled: true, backup_codes_left: 7 });

    const reset = await call('admin', 'post', `/users/${users.reception}/reset-password`, { password: PASSWORD });
    expect(reset.status).toBeLessThan(300);
    expect((await login()).body.accessToken).toBeTruthy();
  });
});
