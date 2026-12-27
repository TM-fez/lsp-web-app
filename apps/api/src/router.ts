import { Router } from 'express';
import { authRouter }      from './modules/auth/auth.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { createContactsRouter } from './modules/crm/contacts/contacts.routes.js';
import { createLeadsRouter } from './modules/crm/leads/leads.routes.js';
import { createReservationsRouter } from './modules/reservations/reservations.routes.js';
import { createStaysRouter } from './modules/stays/stays.routes.js';
import { createCashRouter } from './modules/cash/cash.routes.js';
import { createRoomsRouter } from './modules/rooms/rooms.routes.js';
import { createPropertiesRouter } from './modules/properties/properties.routes.js';
import { createPublicRouter } from './modules/public/public.routes.js';
import { createChannelRouter } from './modules/channel/channel.routes.js';
import { createCheckinsRouter } from './modules/checkins/checkins.routes.js';
import { createAvailabilityRouter } from './modules/availability/availability.routes.js';
import { createFilesRouter } from './modules/files/files.routes.js';
import { createSettingsRouter } from './modules/settings/settings.routes.js';
import { createMaintenanceRouter } from './modules/maintenance/maintenance.routes.js';
import { createPricingRouter } from './modules/pricing/pricing.routes.js';
import { createHousekeepingRouter } from './modules/housekeeping/housekeeping.routes.js';
import { createCockpitRouter } from './modules/cockpit/cockpit.routes.js';
import { createQuotesRouter } from './modules/quotes/quotes.routes.js';
import { createHoldsRouter } from './modules/holds/holds.routes.js';
import { createPaymentsRouter } from './modules/payments/payments.routes.js';
import { createInvoicesRouter } from './modules/invoices/invoices.routes.js';
import { createCronRouter } from './modules/cron/cron.routes.js';
import { createUsersRouter } from './modules/users/users.routes.js';
import { createExpensesRouter } from './modules/expenses/expenses.routes.js';
import { createOperatingExpensesRouter } from './modules/operating-expenses/operating-expenses.routes.js';
import { createPayrollRouter } from './modules/payroll/payroll.routes.js';
import { createReportsRouter } from './modules/reports/reports.routes.js';
import { createFinanceRouter } from './modules/finance/finance.routes.js';
import { createMarketingRouter } from './modules/marketing/marketing.routes.js';
import { createActivityRouter } from './modules/activity/activity.routes.js';
import { createNotificationsRouter } from './modules/notifications/notifications.routes.js';
import { optInPaging } from './core/http/pagination.js';
import { recogniseRevenueAfterWrite } from './modules/revenue/revenue.middleware.js';

const router = Router();

// ── Sprint 1 — Authentication ─────────────────────────────────────────────────
router.use('/auth',      authRouter);

// ── Sprint 1 — Dashboard ──────────────────────────────────────────────────────
router.use('/dashboard', dashboardRouter);

// ── Sprint 1 — CRM (next) ─────────────────────────────────────────────────────
router.use('/contacts',  createContactsRouter());
router.use('/leads',     createLeadsRouter());

// ── Sprint 2 — Reservations ───────────────────────────────────────────────────
router.use(['/reservations', '/payments', '/invoices', '/holds', '/checkins', '/public', '/stays', '/cash'], recogniseRevenueAfterWrite());

// Small "everything" lists: ?limit= / ?page= is opt-in; without them the answer is unchanged.
router.get(['/users', '/payroll/employees', '/expenses', '/operating-expenses'], optInPaging);
router.use('/reservations', createReservationsRouter());
// (091) Stays that already happened, extras, price changes and write-offs; and cash in hand.
router.use('/stays', createStaysRouter());
router.use('/cash', createCashRouter());

// ── Sprint 3 — Rooms ──────────────────────────────────────────────────────────
router.use('/rooms', createRoomsRouter());

// ── Multi-property — Property → Building → Unit (estate setup) ─────────────────
router.use('/properties', createPropertiesRouter());

// ── PUBLIC booking — no auth (guest-facing front door, rate-limited) ───────────
router.use('/public', createPublicRouter());

// ── Channel sync — public, token-guarded iCal export feeds (one .ics per unit) ─
router.use('/ical', createChannelRouter());

// ── Sprint 4 — Check-In / Check-Out ───────────────────────────────────────────
router.use('/checkins', createCheckinsRouter());

// ── Sprint 5 — Availability ───────────────────────────────────────────────────
router.use('/availability', createAvailabilityRouter());

// ── Sprint 6 — Files ──────────────────────────────────────────────────────────
router.use('/files', createFilesRouter());
router.use('/settings', createSettingsRouter());

// ── Sprint 7 — Maintenance ────────────────────────────────────────────────────
router.use('/maintenance', createMaintenanceRouter());

// ── Sprint 8 — Commercial Core (Availability → Quote → Hold → Payment → Confirm)
router.use('/pricing',  createPricingRouter());
router.use('/quotes',   createQuotesRouter());
router.use('/holds',    createHoldsRouter());
router.use('/payments', createPaymentsRouter());
router.use('/invoices', createInvoicesRouter());

// ── Build 2a — Expenses (repair costs; managers approve, Accounts reconciles) ──
router.use('/expenses', createExpensesRouter());

// ── Build 2b — Accounts: operating-expenses ledger + reports/P&L dashboard ─────
router.use('/operating-expenses', createOperatingExpensesRouter());
router.use('/payroll', createPayrollRouter());
router.use('/reports', createReportsRouter());

// ── Phase 4 (P4.2) — Financial Cockpit: real-time receivables / outstanding ledger
router.use('/finance', createFinanceRouter());

// ── Phase 4 (P4.4) — AI target marketing + strategy engine (LLM-gated) ─────────
router.use('/marketing', createMarketingRouter());

// ── Build 2c — Activity feed (shared "what's changed", all staff) ─────────────
router.use('/activity', createActivityRouter());

// ── Phase 2 — Notifications (per-recipient in-app alerts; you see only your own) ─
router.use('/notifications', createNotificationsRouter());

// ── Sprint 9 — Operations Cockpit: housekeeping turn workflow ─────────────────
router.use('/housekeeping', createHousekeepingRouter());
router.use('/cockpit',      createCockpitRouter());

// ── Scheduled jobs — platform cron hits this (secret-guarded), not RBAC ───────
router.use('/cron',         createCronRouter());

// ── Users & Roles — staff login management (admin-only via users.* perms) ─────
router.use('/users',        createUsersRouter());

export { router };
