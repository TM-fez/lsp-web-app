-- (Stays that run themselves, 2026-12-27) Everything the front desk still had to do by hand,
-- or could not do at all.
--
-- 1. THE NIGHT CHECK. A booking nobody checked in stayed "pending" for ever: check-in refuses a
--    stay that has ended, no-show only took a confirmed one, so the only way out was to cancel —
--    which wiped the income of a stay that really happened. Each night such bookings are now
--    asked about on Today; the columns below remember when, and how a booking was closed, so
--    any answer (the app's or a person's) can be undone.
-- 2. THE PRICE OF ONE STAY can be set by a manager, a debt written off by an admin, and extras
--    (laundry, an extra clean, damage) added to the bill. All three move the agreed total
--    (folio_total_amount) — the one figure every invoice is sized from — and each leaves a row.
-- 3. CASH belongs to a named person until Accounts has counted it and the bank has it.
-- 4. A second login step for the people who handle money.
--
-- Additive only: no existing row changes meaning, so it is safe to run on a live database.

-- ── 1. How a booking was asked about, and closed ─────────────────────────────────────────
ALTER TABLE reservations
  ADD COLUMN night_check_asked_on   DATE,
  ADD COLUMN night_check_alerted_on DATE,
  -- What the booking was before it was closed as a no-show or a past stay, when, and by what.
  ADD COLUMN closed_from_status     TEXT CHECK (closed_from_status IN ('PENDING', 'CONFIRMED')),
  ADD COLUMN closed_at              TIMESTAMPTZ,
  ADD COLUMN closed_how             TEXT CHECK (closed_how IN ('NO_SHOW', 'NIGHT_CHECK', 'PAST_STAY')),
  -- A manager set this price by hand: a later date change moves it by the difference and never
  -- re-prices it from the rate card.
  ADD COLUMN price_set_by_hand      BOOLEAN NOT NULL DEFAULT FALSE;

-- The night check's own question: live bookings whose arrival day has gone by.
CREATE INDEX reservations_open_arrival_idx ON reservations (check_in_date)
  WHERE status IN ('PENDING', 'CONFIRMED') AND deleted_at IS NULL;

-- ── 2. Extras on the bill, and changes to the agreed price ───────────────────────────────
-- (ON DELETE CASCADE below only ever fires for test-data purges: the app soft-deletes bookings.)
CREATE TABLE stay_charges (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id UUID NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('LAUNDRY', 'EXTRA_CLEAN', 'DAMAGE', 'OTHER')),
  description    TEXT,
  -- Thebe, VAT included — what the guest is told and pays.
  amount         INTEGER NOT NULL CHECK (amount > 0),
  created_by     UUID NOT NULL REFERENCES users (id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A waived line stays on the bill at zero, with who and why. Never deleted.
  waived_at      TIMESTAMPTZ,
  waived_by      UUID REFERENCES users (id),
  waive_reason   TEXT,
  CHECK ((waived_at IS NULL) = (waived_by IS NULL))
);
CREATE INDEX stay_charges_reservation_idx ON stay_charges (reservation_id, created_at);

CREATE TABLE stay_adjustments (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id UUID NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('PRICE', 'WRITE_OFF')),
  old_total      INTEGER,
  new_total      INTEGER NOT NULL CHECK (new_total >= 0),
  reason         TEXT NOT NULL,
  created_by     UUID NOT NULL REFERENCES users (id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stay_adjustments_reservation_idx ON stay_adjustments (reservation_id, created_at);
CREATE INDEX stay_adjustments_created_idx ON stay_adjustments (created_at DESC, id DESC);

-- ── 3. Cash: taken → handed in → banked ──────────────────────────────────────────────────
CREATE TABLE bank_deposits (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  UUID NOT NULL REFERENCES properties (id),
  reference    TEXT NOT NULL,
  amount       INTEGER NOT NULL CHECK (amount >= 0),
  deposited_on DATE NOT NULL,
  created_by   UUID NOT NULL REFERENCES users (id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX bank_deposits_property_idx ON bank_deposits (property_id, created_at DESC, id DESC);

CREATE TABLE cash_handovers (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id     UUID NOT NULL REFERENCES properties (id),
  from_user_id    UUID NOT NULL REFERENCES users (id),
  received_by     UUID NOT NULL REFERENCES users (id),
  expected_amount INTEGER NOT NULL CHECK (expected_amount > 0),
  counted_amount  INTEGER NOT NULL CHECK (counted_amount >= 0),
  -- Short or over is a fact to explain, never one to hide.
  difference_reason TEXT,
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  deposit_id      UUID REFERENCES bank_deposits (id),
  CHECK (counted_amount = expected_amount OR difference_reason IS NOT NULL)
);
CREATE INDEX cash_handovers_unbanked_idx ON cash_handovers (property_id, received_at) WHERE deposit_id IS NULL;

CREATE TABLE cash_takings (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- One payment, one taking: a retried request can't make someone hold the money twice.
  payment_intent_id UUID NOT NULL UNIQUE REFERENCES payment_intents (id) ON DELETE CASCADE,
  reservation_id    UUID REFERENCES reservations (id) ON DELETE CASCADE,
  property_id       UUID NOT NULL REFERENCES properties (id),
  amount            INTEGER NOT NULL CHECK (amount > 0),
  held_by           UUID NOT NULL REFERENCES users (id),
  taken_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  handover_id       UUID REFERENCES cash_handovers (id)
);
CREATE INDEX cash_takings_in_hand_idx ON cash_takings (property_id, held_by, taken_at) WHERE handover_id IS NULL;

-- ── Cleaning during a long stay ──────────────────────────────────────────────────────────
ALTER TABLE housekeeping_tasks
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'TURNOVER' CHECK (kind IN ('TURNOVER', 'WEEKLY'));

-- ── Reception's own discount limit (whole percent of the stay; NULL = always ask) ────────
ALTER TABLE app_settings
  ADD COLUMN discount_limit_pct INTEGER CHECK (discount_limit_pct BETWEEN 0 AND 100),
  -- The night check only ever CLOSES bookings arriving on or after this day. Everything older is
  -- the backlog that built up before it existed: listed for staff to answer, never closed for them.
  ADD COLUMN night_check_from DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Africa/Gaborone')::date;

-- ── 4. Two-step login ────────────────────────────────────────────────────────────────────
CREATE TABLE user_two_step (
  user_id       UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  -- Encrypted (AES-256-GCM); the key is never in the database.
  secret        TEXT NOT NULL,
  -- NULL until the person has typed one right code: a half-finished set-up never locks them out.
  confirmed_at  TIMESTAMPTZ,
  -- The last 30-second step accepted, so a code seen over a shoulder can't be used again.
  last_step     BIGINT NOT NULL DEFAULT 0,
  backup_hashes TEXT[] NOT NULL DEFAULT '{}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── Permissions ──────────────────────────────────────────────────────────────────────────
INSERT INTO permissions (name, module) VALUES
  ('stay_charges.create', 'stay_money'),
  ('stay_charges.waive',  'stay_money'),
  ('stay_price.set',      'stay_money'),
  ('stay_debt.write_off', 'stay_money'),
  ('cash.take',           'stay_money'),
  ('cash.receive',        'stay_money')
ON CONFLICT (name) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON (r.name, p.name) IN (
    ('admin', 'stay_charges.create'), ('admin', 'stay_charges.waive'), ('admin', 'stay_price.set'),
    ('admin', 'stay_debt.write_off'), ('admin', 'cash.take'), ('admin', 'cash.receive'),
    ('operations', 'stay_charges.create'), ('operations', 'stay_charges.waive'),
    ('operations', 'stay_price.set'), ('operations', 'cash.take'), ('operations', 'cash.receive'),
    ('reception', 'stay_charges.create'), ('reception', 'cash.take'),
    ('housekeeping', 'stay_charges.create'), ('housekeeping', 'cash.take'),
    ('accounts', 'stay_charges.create'), ('accounts', 'cash.take'), ('accounts', 'cash.receive')
  )
ON CONFLICT DO NOTHING;

-- ── The activity feed knows which property these rows belong to (migration 088) ──────────
CREATE OR REPLACE FUNCTION audit_property_of(p_entity TEXT, p_eid UUID) RETURNS UUID
LANGUAGE sql STABLE AS $$
  SELECT CASE p_entity
    WHEN 'reservations' THEN
      (SELECT b.property_id FROM reservations r JOIN rooms rm ON rm.id = r.room_id
         JOIN buildings b ON b.id = rm.building_id WHERE r.id = p_eid)
    WHEN 'rooms' THEN
      (SELECT b.property_id FROM rooms rm JOIN buildings b ON b.id = rm.building_id WHERE rm.id = p_eid)
    WHEN 'channel_collision' THEN
      (SELECT b.property_id FROM rooms rm JOIN buildings b ON b.id = rm.building_id WHERE rm.id = p_eid)
    WHEN 'housekeeping_tasks' THEN
      (SELECT b.property_id FROM housekeeping_tasks t JOIN rooms rm ON rm.id = t.room_id
         JOIN buildings b ON b.id = rm.building_id WHERE t.id = p_eid)
    WHEN 'maintenance_work_orders' THEN
      (SELECT b.property_id FROM maintenance_work_orders w JOIN rooms rm ON rm.id = w.room_id
         JOIN buildings b ON b.id = rm.building_id WHERE w.id = p_eid)
    WHEN 'maintenance_expense' THEN
      (SELECT b.property_id FROM maintenance_work_orders w JOIN rooms rm ON rm.id = w.room_id
         JOIN buildings b ON b.id = rm.building_id WHERE w.id = p_eid)
    WHEN 'occupancy' THEN
      (SELECT b.property_id FROM occupancy o JOIN rooms rm ON rm.id = o.room_id
         JOIN buildings b ON b.id = rm.building_id WHERE o.id = p_eid)
    WHEN 'holds' THEN
      (SELECT b.property_id FROM holds h JOIN rooms rm ON rm.id = h.room_id
         JOIN buildings b ON b.id = rm.building_id WHERE h.id = p_eid)
    WHEN 'invoices' THEN
      (SELECT b.property_id FROM invoices i JOIN reservations r ON r.id = i.reservation_id
         JOIN rooms rm ON rm.id = r.room_id JOIN buildings b ON b.id = rm.building_id WHERE i.id = p_eid)
    WHEN 'payment_intents' THEN
      (SELECT b.property_id FROM payment_intents pi
         LEFT JOIN holds h ON h.id = pi.hold_id
         LEFT JOIN invoices pinv ON pinv.id = pi.invoice_id
         JOIN rooms rm ON rm.id = coalesce(
           h.room_id,
           (SELECT res.room_id FROM reservations res WHERE res.id = coalesce(h.reservation_id, pinv.reservation_id)))
         JOIN buildings b ON b.id = rm.building_id WHERE pi.id = p_eid)
    WHEN 'leads' THEN (SELECT l.property_id FROM leads l WHERE l.id = p_eid)
    WHEN 'buildings' THEN (SELECT bl.property_id FROM buildings bl WHERE bl.id = p_eid)
    WHEN 'properties' THEN p_eid
    WHEN 'operating_expense' THEN (SELECT oe.property_id FROM operating_expenses oe WHERE oe.id = p_eid)
    WHEN 'stay_charges' THEN
      (SELECT b.property_id FROM stay_charges sc JOIN reservations r ON r.id = sc.reservation_id
         JOIN rooms rm ON rm.id = r.room_id JOIN buildings b ON b.id = rm.building_id WHERE sc.id = p_eid)
    WHEN 'cash_takings' THEN (SELECT ct.property_id FROM cash_takings ct WHERE ct.id = p_eid)
    WHEN 'cash_handovers' THEN (SELECT ch.property_id FROM cash_handovers ch WHERE ch.id = p_eid)
    WHEN 'bank_deposits' THEN (SELECT bd.property_id FROM bank_deposits bd WHERE bd.id = p_eid)
    ELSE NULL
  END
$$;
