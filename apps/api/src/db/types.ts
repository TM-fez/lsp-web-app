import type { Generated, Insertable, Selectable, Updateable } from 'kysely';

// ── Tables ────────────────────────────────────────────────────────────────────

export interface RolesTable {
  id: Generated<number>;
  name: string;
}

export interface PermissionsTable {
  id: Generated<number>;
  name: string;
  module: string;
}

export interface RolePermissionsTable {
  role_id: number;
  permission_id: number;
}

export interface UsersTable {
  id: Generated<string>;
  role_id: number;
  name: string;
  email: string;
  password_hash: string;
  active: Generated<boolean>;
  // Team rank within a role (e.g. head cleaner / vice) — not a separate role.
  is_lead: Generated<boolean>;
  avatar_file_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// Per-user EXTRA permission grants on top of the role (second-hat staff,
// e.g. a cleaner who also covers reception). Unioned at login.
export interface UserPermissionsTable {
  user_id: string;
  permission_id: number;
}

export interface RefreshTokensTable {
  id: Generated<string>;
  user_id: string;
  token_hash: string;
  expires_at: Date;
  revoked: Generated<boolean>;
  // (078) When it was revoked — tells a stolen token's reuse from a two-tab race.
  revoked_at: Date | null;
  // (H7, migration 072) One login = one session; rotation carries it forward.
  session_id: string;
  created_at: Generated<Date>;
}

// (081) Idempotency keys — a served request's stored response, so a double-submit replays it.
export interface IdempotencyKeysTable {
  id: Generated<string>;
  user_id: string;
  endpoint: string;
  key: string;
  request_hash: string;
  state: Generated<'IN_PROGRESS' | 'COMPLETED'>;
  response_status: number | null;
  response_body: unknown | null;
  created_at: Generated<Date>;
  completed_at: Date | null;
  expires_at: Generated<Date>;
}

export interface FilesTable {
  id: Generated<string>;
  original_name: string;
  stored_name: string;
  mime_type: string;
  extension: string;
  size_bytes: number;
  checksum: string;
  storage_driver: 'local' | 's3';
  bucket: string | null;
  path: string;
  is_public: Generated<boolean>;
  // (P6, migration 073) Only for standalone library uploads; linked files derive theirs.
  category: 'CONTRACTS' | 'COMPLIANCE' | 'OTHER' | null;
  property_id: string | null;
  created_by: string;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ContactsTable {
  id: Generated<string>;
  type: 'individual' | 'company';
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  address: string | null;
  notes: string | null;
  avatar_file_id: string | null;
  // Stays completed in the previous booking system (migration 062). Count only — the Little
  // Hotelier export carried no dates or amounts. 0 for guests originating in LSP.
  previous_stays: Generated<number>;
  created_by: string;
  updated_by: string;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  // (089) Deliberately shares its email with another guest ("Save anyway" / public possible duplicate).
  email_shared: Generated<boolean>;
}

export interface LeadsTable {
  id: Generated<string>;
  title: string;
  description: string | null;
  status: 'NEW' | 'CONTACTED' | 'QUALIFIED' | 'CONVERTED' | 'LOST';
  contact_id: string | null;
  source: string | null;
  phone: string | null;
  // The booking this enquiry became (migration 060), set on convert-to-booking.
  converted_reservation_id: string | null;
  // (Round 4, migration 082) The property the enquiry is about. NULL = not assigned (website
  // enquiries): visible to its creator and to people who can see every property.
  property_id: string | null;
  created_by: string;
  updated_by: string;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ReservationsTable {
  id: Generated<string>;
  contact_id: string;
  room_id: string;
  check_in_date: Date;
  check_out_date: Date;
  status: 'PENDING' | 'CONFIRMED' | 'CHECKED_IN' | 'CHECKED_OUT' | 'CANCELLED' | 'BLOCKED' | 'NO_SHOW';
  notes: string | null;
  // Unified booking origin (migration 046 channel sync + 050 widening): one column
  // serving both the iCal import (DIRECT/WEBSITE/BOOKING_COM) and CRM "direct vs OTA"
  // reporting (walk-in/phone/email/corporate). DB defaults to DIRECT (hence Generated).
  // external_uid is the Booking.com VEVENT UID kept for OTA-imported BLOCKED rows.
  source: Generated<'DIRECT' | 'WEBSITE' | 'WALK_IN' | 'PHONE' | 'EMAIL' | 'BOOKING_COM' | 'CORPORATE' | 'OTHER'>;
  external_uid: string | null;
  // CRM fields (migration 057): who arranged the booking and who the invoice
  // goes to — both real contacts, both optional (individual stays have neither).
  booking_coordinator_id: string | null;
  billing_contact_id: string | null;
  // Guest self check-in (migration 058): when the guest confirmed their own contact
  // details from the in-apartment QR (turns an anonymous OTA stay into a CRM contact).
  self_checkin_at: Date | null;
  // Post-stay follow-up (migration 059): when the automated thank-you / book-direct
  // email went out — the daily sweep sends it once, then this row falls out of scope.
  post_stay_email_at: Date | null;
  // Build 2b — per-booking discount + manager sign-off.
  discount_type: 'PERCENT' | 'FIXED' | null;
  discount_value: number | null;
  discount_reason: string | null;
  discount_requested_by: string | null;
  discount_approved_by: string | null;
  discount_approved_at: Date | null;
  // Folio (migration 067) — the MONEY axis, orthogonal to `status`.
  // folio_total_amount is the AGREED price of the stay in thebe, frozen when the
  // booking is first confirmed or paid, so a later rate-plan change cannot rewrite
  // history (LSP is the book of record for revenue — G30). NULL means "not yet
  // frozen": the folio read falls back to live pricing via priceReservation().
  // Paid / outstanding are NOT stored — they are derived from invoices at read time,
  // because a second writable source of "how much has been paid" would drift from the
  // invoices exactly the way D01's two definitions of "blocked" drifted.
  // ⚠️ No availability, overlap or channel-export query may reference these columns.
  folio_total_amount: number | null;
  folio_currency: Generated<string>;
  // Who said "the stay is on", and whether they said it with money in hand.
  // CONFIRMED is decoupled from paid (owner decision 2026-09-07, amends invariant 3):
  // settlePaid() sets this false, confirmWithoutPayment() sets it true.
  confirmed_at: Date | null;
  confirmed_by: string | null;
  confirmed_without_payment: Generated<boolean>;
  confirmation_note: string | null;
  // Night check + past stays (migration 091): when staff were asked about a missed arrival,
  // when managers were told nobody answered, and what the booking was before it was closed —
  // which is what makes closing it undoable.
  night_check_asked_on: Date | null;
  night_check_alerted_on: Date | null;
  closed_from_status: 'PENDING' | 'CONFIRMED' | null;
  closed_at: Date | null;
  closed_how: 'NO_SHOW' | 'NIGHT_CHECK' | 'PAST_STAY' | null;
  // A manager set the agreed price by hand; date changes move it by the difference only.
  price_set_by_hand: Generated<boolean>;
  created_by: string;
  updated_by: string;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  document_file_id?: string | null;
}

export interface RoomsTable {
  id: Generated<string>;
  name: string;
  code: string;
  type: 'STANDARD' | 'DELUXE' | 'SUITE' | 'CONFERENCE' | 'CUSTOM';
  status: 'AVAILABLE' | 'OCCUPIED' | 'MAINTENANCE' | 'OUT_OF_SERVICE';
  housekeeping_status: Generated<'READY' | 'DIRTY' | 'CLEANING' | 'INSPECTED'>;
  capacity: number;
  notes: string | null;
  // Channel sync (migration 046): per-unit iCal export secret (the unguessable URL we
  // give Booking.com) and the Booking.com calendar URL we import this unit's OTA bookings from.
  ical_token: Generated<string>;
  booking_ical_url: string | null;
  // Guest self check-in (migration 058): a separate per-unit secret embedded in the
  // in-apartment QR sticker, so scanning it captures the guest's own contact details.
  guest_qr_token: Generated<string>;
  // Multi-property (migration 040): a unit belongs to a building; floor is an optional label.
  building_id: string | null;
  floor: number | null;
  // Ownership (migration 054): whose unit this is — Lifestyle's own or a third-party
  // landlord's — so repair costs map to the right owner. Landlord contact is free
  // text, mirroring contractor_name/phone on work orders.
  ownership: Generated<'LIFESTYLE' | 'LANDLORD'>;
  landlord_name: string | null;
  landlord_phone: string | null;
  created_by: string;
  updated_by: string;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  image_file_id?: string | null;
}

export interface PropertiesTable {
  id: Generated<string>;
  name: string;
  code: string | null;
  location: string | null;
  active: Generated<boolean>;
  created_by: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// User → property membership (Phase 1 multi-property scope).
export interface UserPropertiesTable {
  user_id: string;
  property_id: string;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface BuildingsTable {
  id: Generated<string>;
  property_id: string;
  name: string;
  code: string | null;
  active: Generated<boolean>;
  created_by: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OccupancyTable {
  id: Generated<string>;
  reservation_id: string;
  room_id: string;
  status: 'CHECKED_IN' | 'CHECKED_OUT';
  checked_in_at: Generated<Date>;
  checked_out_at: Date | null;
  guest_count: Generated<number>;
  notes: string | null;
  created_by: string;
  updated_by: string;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  document_file_id?: string | null;
}

export interface MaintenanceWorkOrdersTable {
  id: Generated<string>;
  room_id: string;
  title: string;
  description: string | null;
  status: 'OPEN' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED' | 'CANCELLED';
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  reported_by: string;
  assigned_to: string | null;
  completed_by: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  // Build 2a — contractor cost + spend-approval / reconciliation flow.
  contractor_name: string | null;
  contractor_phone: string | null;
  cost_amount: number | null;
  cost_approved_by: string | null;
  cost_approved_at: Date | null;
  cost_reconciled_by: string | null;
  cost_reconciled_at: Date | null;
  before_file_id: string | null;
  after_file_id: string | null;
  // (085) Nights a HIGH/CRITICAL repair takes the unit out of use, half-open [from, to).
  // Both null = no window: the unit is under MAINTENANCE for every date instead.
  blocks_from: Date | string | null;
  blocks_to: Date | string | null;
  opened_at: Generated<Date>;
  started_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HousekeepingTasksTable {
  // TURNOVER after a departure; WEEKLY while a long-stay guest is still in the unit (091).
  kind: Generated<'TURNOVER' | 'WEEKLY'>;
  id: Generated<string>;
  room_id: string;
  occupancy_id: string | null;
  status: Generated<'OPEN' | 'CLEANING' | 'INSPECTED' | 'DONE'>;
  assigned_to: string | null;
  notes: string | null;
  opened_at: Generated<Date>;
  started_at: Date | null;
  inspected_at: Date | null;
  completed_at: Date | null;
  // Three-stage accountability (migration 055): who cleaned, who validated,
  // who signed the unit back to READY.
  started_by: string | null;
  inspected_by: string | null;
  signed_off_by: string | null;
  created_by: string;
  updated_by: string;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// The company cleaning standard (migration 056) — manager-maintained items every
// turn must satisfy before supervisor validation.
export interface HousekeepingChecklistItemsTable {
  id: Generated<string>;
  label: string;
  sort_order: Generated<number>;
  active: Generated<boolean>;
  created_by: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// One tick per item per task (migration 056). Unticking deletes the row.
export interface HousekeepingTaskChecksTable {
  task_id: string;
  item_id: string;
  checked_by: string;
  checked_at: Generated<Date>;
}

export interface AuditLogsTable {
  id: Generated<string>;
  request_id: string | null;
  user_id: string | null;
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  entity: string;
  entity_id: string;
  diff: unknown | null;
  ip_address: string | null;
  created_at: Generated<Date>;
  // (088) Set by trigger on insert — never written by the app.
  property_id: Generated<string | null>;
  scope_kind: Generated<'P' | 'G' | 'C'>;
}

// Phase 2 — Notifications. One row per recipient (fan-out at emit time), so
// read/unread state is per-user and a recipient only queries `user_id = me`.
export interface NotificationsTable {
  id: Generated<string>;
  user_id: string;                 // recipient
  property_id: string | null;      // context; NULL = company-wide
  type: string;                    // e.g. 'reminder.checkout_due'
  title: string;
  body: string | null;
  entity_type: string | null;      // deep-link target table
  entity_id: string | null;        // deep-link target id
  link: string | null;             // optional web path
  dedup_key: string | null;        // stable key for idempotent reminders (NULL = ad-hoc)
  read_at: Date | null;
  created_at: Generated<Date>;
}

// ── Sprint 8 — Commercial Core ────────────────────────────────────────────────
// All money columns are INTEGER minor units (thebe; 100 = 1 BWP).

export interface RatePlansTable {
  id: Generated<string>;
  unit_type: 'STANDARD' | 'DELUXE' | 'SUITE' | 'CONFERENCE' | 'CUSTOM';
  name: string;
  nightly_rate: number;
  weekly_rate: number;
  monthly_rate: number;
  min_nights: Generated<number>;
  max_guests: Generated<number>;
  deposit_pct: Generated<number>;
  tax_rate_bps: Generated<number>;
  currency: Generated<string>;
  active: Generated<boolean>;
  created_by: string;
  updated_by: string;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface QuotesTable {
  id: Generated<string>;
  rate_plan_id: string;
  unit_type: 'STANDARD' | 'DELUXE' | 'SUITE' | 'CONFERENCE' | 'CUSTOM';
  check_in_date: Date;
  check_out_date: Date;
  guests: Generated<number>;
  nights: number;
  currency: Generated<string>;
  base_amount: number;
  adjustment_amount: Generated<number>;
  adjustment_reason: string | null;
  tax_rate_bps: number;
  tax_amount: number;
  deposit_amount: number;
  total_amount: number;
  breakdown: Generated<unknown>;
  status: Generated<'ACTIVE' | 'EXPIRED' | 'CONSUMED'>;
  created_by: string;
  override_by: string | null;
  expires_at: Date;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HoldsTable {
  id: Generated<string>;
  quote_id: string;
  reservation_id: string | null;
  room_id: string | null;
  // (084) Copied from the quote by trigger — the exclusion constraint needs them on the row.
  check_in_date: Generated<Date | null>;
  check_out_date: Generated<Date | null>;
  status: Generated<'HELD' | 'CONFIRMED' | 'EXPIRED' | 'RELEASED'>;
  held_until: Date;
  retry_count: Generated<number>;
  release_reason: string | null;
  created_by: string;
  updated_by: string;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PaymentIntentsTable {
  id: Generated<string>;
  // Null when the payment was recorded straight against an invoice (migration 071):
  // an intent hangs off a hold OR an invoice, never nothing.
  hold_id: string | null;
  quote_id: string | null;
  invoice_id: string | null;
  purpose: Generated<'DEPOSIT' | 'BALANCE'>;
  amount: number;
  currency: Generated<string>;
  method: 'CARD' | 'MOBILE_MONEY' | 'EFT' | 'CASH' | 'CORPORATE_CREDIT' | 'OTHER';
  status: Generated<'PENDING' | 'RETRY' | 'PAID' | 'FAILED' | 'EXPIRED'>;
  attempts: Generated<number>;
  max_attempts: Generated<number>;
  last_error: string | null;
  paid_at: Date | null;
  created_by: string;
  updated_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PaymentAttemptsTable {
  id: Generated<string>;
  payment_intent_id: string;
  attempt_no: number;
  outcome: 'INITIATED' | 'SUCCESS' | 'FAILURE';
  method: 'CARD' | 'MOBILE_MONEY' | 'EFT' | 'CASH' | 'CORPORATE_CREDIT' | 'OTHER';
  reference: string | null;
  note: string | null;
  created_by: string;
  created_at: Generated<Date>;
}

export interface InvoicesTable {
  id: Generated<string>;
  number: string;
  hold_id: string | null;
  quote_id: string | null;
  reservation_id: string | null;
  kind: 'DEPOSIT' | 'BALANCE' | 'REFUND';
  currency: Generated<string>;
  subtotal_amount: number;
  tax_rate_bps: number;
  tax_amount: number;
  total_amount: number;
  status: Generated<'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'REFUNDED' | 'VOID'>;
  receipt_file_id: string | null;
  // Payment due day, Africa/Gaborone (migration 071). Null for refund credit notes.
  due_date: Date | string | null;
  // (075) On a REFUND credit note: the invoice it gives money back on. Null on history.
  refund_of_invoice_id: string | null;
  issued_by: string;
  created_by: string;
  updated_by: string;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface RevenueRecognitionTable {
  id: Generated<string>;
  reservation_id: string;
  room_id: string;
  stay_date: Date | string;
  currency: Generated<string>;
  amount: number;
  tax_amount: number;
  tax_rate_bps: number;
  total_source: 'FOLIO' | 'PRICED';
  version: Generated<number>;
  superseded_at: Date | null;
  superseded_by: string | null;
  superseded_reason: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface DocumentNumberSeriesTable {
  prefix: string;
  year: number;
  last_value: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OperatingExpensesTable {
  id: Generated<string>;
  property_id: string | null;
  category: 'RENT' | 'PAYROLL' | 'UTILITIES' | 'MARKETING' | 'INSURANCE' | 'SUPPLIES' | 'SOFTWARE' | 'OTHER';
  description: string;
  vendor: string | null;
  amount: number;
  currency: Generated<string>;
  incurred_on: Date;
  notes: string | null;
  receipt_file_id: string | null;
  created_by: string;
  updated_by: string;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface RecurringOperatingCostsTable {
  id: Generated<string>;
  property_id: string | null;
  category: 'RENT' | 'PAYROLL' | 'UTILITIES' | 'MARKETING' | 'INSURANCE' | 'SUPPLIES' | 'SOFTWARE' | 'OTHER';
  description: string;
  vendor: string | null;
  amount: number;
  day_of_month: Generated<number>;
  active: Generated<boolean>;
  notes: string | null;
  created_by: string;
  updated_by: string;
  deleted_at: Date | null;
  deleted_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface StaffCompensationTable {
  user_id: string;
  job_title: string | null;
  gross_amount: number;
  frequency: 'MONTHLY' | 'WEEKLY';
  payment_method: string | null;
  bank_name: string | null;
  bank_account: string | null;
  start_date: Date | null;
  active: Generated<boolean>;
  notes: string | null;
  // (086) The one property this person's pay is costed to. Null = company-level.
  home_property_id: string | null;
  created_by: string;
  updated_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── Database interface ────────────────────────────────────────────────────────

// (P7, migration 074) One row (id = 1). NULL = not set → code falls back to built-in values.
export interface AppSettingsTable {
  id: Generated<number>;
  company_name: string | null;
  company_address: string | null;
  company_phone: string | null;
  company_email: string | null;
  vat_number: string | null;
  bank_name: string | null;
  bank_account_name: string | null;
  bank_account_number: string | null;
  bank_branch_code: string | null;
  invoice_footer: string | null;
  invoice_terms_days: number | null;
  website_hold_hours: number | null;
  discount_limit_pct: number | null;
  night_check_from: Generated<Date>;
  updated_by: string | null;
  updated_at: Generated<Date>;
}
export type AppSettingsRow = Selectable<AppSettingsTable>;

// ── Extras, price changes and cash (migration 091) ──────────────────────────────
export interface StayChargesTable {
  id: Generated<string>;
  reservation_id: string;
  kind: 'LAUNDRY' | 'EXTRA_CLEAN' | 'DAMAGE' | 'OTHER';
  description: string | null;
  amount: number;
  created_by: string;
  created_at: Generated<Date>;
  waived_at: Date | null;
  waived_by: string | null;
  waive_reason: string | null;
}
export interface StayAdjustmentsTable {
  id: Generated<string>;
  reservation_id: string;
  kind: 'PRICE' | 'WRITE_OFF';
  old_total: number | null;
  new_total: number;
  reason: string;
  created_by: string;
  created_at: Generated<Date>;
}
export interface BankDepositsTable {
  id: Generated<string>;
  property_id: string;
  reference: string;
  amount: number;
  deposited_on: Date;
  created_by: string;
  created_at: Generated<Date>;
}
export interface CashHandoversTable {
  id: Generated<string>;
  property_id: string;
  from_user_id: string;
  received_by: string;
  expected_amount: number;
  counted_amount: number;
  difference_reason: string | null;
  received_at: Generated<Date>;
  deposit_id: string | null;
}
export interface CashTakingsTable {
  id: Generated<string>;
  payment_intent_id: string;
  reservation_id: string | null;
  property_id: string;
  amount: number;
  held_by: string;
  taken_at: Generated<Date>;
  handover_id: string | null;
}
export interface UserTwoStepTable {
  user_id: string;
  secret: string;
  confirmed_at: Date | null;
  last_step: Generated<string>; // BIGINT: node-postgres returns text
  backup_hashes: Generated<string[]>;
  created_at: Generated<Date>;
}

export interface Database {
  stay_charges: StayChargesTable;
  stay_adjustments: StayAdjustmentsTable;
  bank_deposits: BankDepositsTable;
  cash_handovers: CashHandoversTable;
  cash_takings: CashTakingsTable;
  user_two_step: UserTwoStepTable;
  app_settings: AppSettingsTable;
  roles: RolesTable;
  permissions: PermissionsTable;
  role_permissions: RolePermissionsTable;
  user_permissions: UserPermissionsTable;
  users: UsersTable;
  refresh_tokens: RefreshTokensTable;
  idempotency_keys: IdempotencyKeysTable;
  files: FilesTable;
  contacts: ContactsTable;
  leads: LeadsTable;
  reservations: ReservationsTable;
  rooms: RoomsTable;
  properties: PropertiesTable;
  user_properties: UserPropertiesTable;
  buildings: BuildingsTable;
  occupancy: OccupancyTable;
  maintenance_work_orders: MaintenanceWorkOrdersTable;
  housekeeping_tasks: HousekeepingTasksTable;
  housekeeping_checklist_items: HousekeepingChecklistItemsTable;
  housekeeping_task_checks: HousekeepingTaskChecksTable;
  audit_logs: AuditLogsTable;
  notifications: NotificationsTable;
  rate_plans: RatePlansTable;
  quotes: QuotesTable;
  holds: HoldsTable;
  payment_intents: PaymentIntentsTable;
  payment_attempts: PaymentAttemptsTable;
  invoices: InvoicesTable;
  document_number_series: DocumentNumberSeriesTable;
  revenue_recognition: RevenueRecognitionTable;
  operating_expenses: OperatingExpensesTable;
  recurring_operating_costs: RecurringOperatingCostsTable;
  staff_compensation: StaffCompensationTable;
}

// ── Row type helpers ──────────────────────────────────────────────────────────

export type UserRow       = Selectable<UsersTable>;
export type NewUser       = Insertable<UsersTable>;
export type UpdateUser    = Updateable<UsersTable>;

export type ContactRow    = Selectable<ContactsTable>;
export type NewContact    = Insertable<ContactsTable>;
export type UpdateContact = Updateable<ContactsTable>;

export type LeadRow       = Selectable<LeadsTable>;
export type NewLead       = Insertable<LeadsTable>;
export type UpdateLead    = Updateable<LeadsTable>;

export type ReservationRow    = Selectable<ReservationsTable>;
export type NewReservation    = Insertable<ReservationsTable>;
export type UpdateReservation = Updateable<ReservationsTable>;

export type RoomRow       = Selectable<RoomsTable>;
export type NewRoom       = Insertable<RoomsTable>;
export type UpdateRoom    = Updateable<RoomsTable>;

export type PropertyRow    = Selectable<PropertiesTable>;
export type NewProperty    = Insertable<PropertiesTable>;
export type UpdateProperty = Updateable<PropertiesTable>;

export type UserPropertyRow = Selectable<UserPropertiesTable>;
export type NewUserProperty = Insertable<UserPropertiesTable>;

export type BuildingRow    = Selectable<BuildingsTable>;
export type NewBuilding    = Insertable<BuildingsTable>;
export type UpdateBuilding = Updateable<BuildingsTable>;

export type OccupancyRow    = Selectable<OccupancyTable>;
export type NewOccupancy    = Insertable<OccupancyTable>;
export type UpdateOccupancy = Updateable<OccupancyTable>;

export type AuditLogRow   = Selectable<AuditLogsTable>;
export type NewAuditLog   = Insertable<AuditLogsTable>;

export type NotificationRow = Selectable<NotificationsTable>;
export type NewNotification = Insertable<NotificationsTable>;

export type FileRow       = Selectable<FilesTable>;
export type NewFile       = Insertable<FilesTable>;
export type UpdateFile    = Updateable<FilesTable>;

export type MaintenanceWorkOrderRow       = Selectable<MaintenanceWorkOrdersTable>;
export type NewMaintenanceWorkOrder       = Insertable<MaintenanceWorkOrdersTable>;
export type UpdateMaintenanceWorkOrder    = Updateable<MaintenanceWorkOrdersTable>;

export type HousekeepingTaskRow    = Selectable<HousekeepingTasksTable>;
export type NewHousekeepingTask    = Insertable<HousekeepingTasksTable>;
export type UpdateHousekeepingTask = Updateable<HousekeepingTasksTable>;

export type HousekeepingChecklistItemRow = Selectable<HousekeepingChecklistItemsTable>;
export type HousekeepingTaskCheckRow     = Selectable<HousekeepingTaskChecksTable>;

// ── Sprint 8 — Commercial Core row helpers ────────────────────────────────────

export type RatePlanRow    = Selectable<RatePlansTable>;
export type NewRatePlan    = Insertable<RatePlansTable>;
export type UpdateRatePlan = Updateable<RatePlansTable>;

export type QuoteRow       = Selectable<QuotesTable>;
export type NewQuote       = Insertable<QuotesTable>;
export type UpdateQuote    = Updateable<QuotesTable>;

export type HoldRow        = Selectable<HoldsTable>;
export type NewHold        = Insertable<HoldsTable>;
export type UpdateHold     = Updateable<HoldsTable>;

export type PaymentIntentRow    = Selectable<PaymentIntentsTable>;
export type NewPaymentIntent    = Insertable<PaymentIntentsTable>;
export type UpdatePaymentIntent = Updateable<PaymentIntentsTable>;

export type PaymentAttemptRow   = Selectable<PaymentAttemptsTable>;
export type NewPaymentAttempt   = Insertable<PaymentAttemptsTable>;

export type InvoiceRow     = Selectable<InvoicesTable>;
export type NewInvoice     = Insertable<InvoicesTable>;
export type UpdateInvoice  = Updateable<InvoicesTable>;

export type DocumentNumberSeriesRow = Selectable<DocumentNumberSeriesTable>;

export type RevenueRecognitionRow = Selectable<RevenueRecognitionTable>;
export type NewRevenueRecognition = Insertable<RevenueRecognitionTable>;

export type OperatingExpenseRow    = Selectable<OperatingExpensesTable>;
export type NewOperatingExpense    = Insertable<OperatingExpensesTable>;
export type UpdateOperatingExpense = Updateable<OperatingExpensesTable>;

export type RecurringCostRow    = Selectable<RecurringOperatingCostsTable>;
export type NewRecurringCost    = Insertable<RecurringOperatingCostsTable>;
export type UpdateRecurringCost = Updateable<RecurringOperatingCostsTable>;

export type StaffCompensationRow    = Selectable<StaffCompensationTable>;
export type NewStaffCompensation    = Insertable<StaffCompensationTable>;
export type UpdateStaffCompensation = Updateable<StaffCompensationTable>;
