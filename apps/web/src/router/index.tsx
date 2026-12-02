import { createBrowserRouter, Navigate, Outlet } from 'react-router-dom';
import { useAuthStore } from '@/store/auth';
import { AppShell } from '@/components/layout/AppShell';
import { PropertyGate } from '@/features/auth/PropertyGate';
import { LoginPage } from '@/features/auth/LoginPage';
import { ReservationsPage } from '@/features/reservations/ReservationsPage';
import { CalendarPage } from '@/features/calendar/CalendarPage';
import { LeadsPage } from '@/features/leads/LeadsPage';
import { GuestsPage } from '@/features/guests/GuestsPage';
import { HousekeepingDashboardPage } from '@/features/housekeeping/HousekeepingDashboardPage';
import { HousekeepingPage } from '@/features/housekeeping/HousekeepingPage';
import { HousekeepingBoardPage } from '@/features/housekeeping/HousekeepingBoardPage';
import { MaintenanceDashboardPage } from '@/features/maintenance/MaintenanceDashboardPage';
import { MaintenancePage } from '@/features/maintenance/MaintenancePage';
import { RoomsPage } from '@/features/rooms/RoomsPage';
import { PropertiesPage } from '@/features/properties/PropertiesPage';
import { PricingPage } from '@/features/pricing/PricingPage';
import { UsersPage } from '@/features/users/UsersPage';
import { ExpensesPage } from '@/features/expenses/ExpensesPage';
import { ReportsPage } from '@/features/reports/ReportsPage';
import { OwnerStatementsPage } from '@/features/owners/OwnerStatementsPage';
import { OwnerStatementPrintPage } from '@/features/owners/OwnerStatementPrintPage';
import { OperationalCockpitPage } from '@/features/operations/OperationalCockpitPage';
import { MarketingPage } from '@/features/marketing/MarketingPage';
import { InvoicesPage } from '@/features/invoices/InvoicesPage';
import { PaymentsPage } from '@/features/payments/PaymentsPage';
import { InvoiceDocumentPage } from '@/features/invoices/InvoiceDocumentPage';
import { ReportStatementPage } from '@/features/reports/ReportStatementPage';
import { OperatingExpensesPage } from '@/features/operating-expenses/OperatingExpensesPage';
import { PayrollPage } from '@/features/payroll/PayrollPage';
import { FinanceCockpitPage } from '@/features/finance/FinanceCockpitPage';
import { StayPage } from '@/features/stay/StayPage';
import { ManageBookingPage } from '@/features/stay/ManageBookingPage';
import { GuestCheckinPage } from '@/features/stay/GuestCheckinPage';
import { EnquirePage } from '@/features/stay/EnquirePage';
import { FilesPage } from '@/features/files/FilesPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { DeskShell } from '@/features/desk/DeskShell';
import { TodayPage } from '@/features/desk/TodayPage';
import { BookingsPage as DeskBookingsPage } from '@/features/desk/BookingsPage';
import { UnitsPage as DeskUnitsPage } from '@/features/desk/UnitsPage';
import { GuestsPage as DeskGuestsPage } from '@/features/desk/GuestsPage';
import { HomeRoute } from './HomeRoute';
import { RouteGuard } from '@/components/layout/RouteGuard';

function ProtectedRoute() {
  const token = useAuthStore((s) => s.accessToken);
  if (!token) return <Navigate to="/login" replace />;
  return <Outlet />;
}

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/stay', element: <StayPage /> },
  { path: '/stay/manage', element: <ManageBookingPage /> },
  { path: '/stay/checkin', element: <GuestCheckinPage /> },
  { path: '/enquire', element: <EnquirePage /> },
  {
    element: <ProtectedRoute />,
    children: [
      // Chrome-less, authed — opens clean for printing / save-as-PDF.
      { path: '/invoices/:id/print', element: <RouteGuard><InvoiceDocumentPage /></RouteGuard> },
      { path: '/reports/print', element: <RouteGuard><ReportStatementPage /></RouteGuard> },
      { path: '/owners/print', element: <RouteGuard><OwnerStatementPrintPage /></RouteGuard> },
      {
        // Requires an active property to be chosen before any scoped screen loads.
        element: <PropertyGate />,
        children: [
          // Chrome-less full-screen tablet board (Phase 3) — no sidebar/topbar,
          // meant to be pinned on a housekeeping tablet.
          { path: '/housekeeping/board', element: <RouteGuard><HousekeepingBoardPage /></RouteGuard> },
          // (Desk) The day-shaped front desk: Today, Bookings, Units, Guests. Its own frame (no
          // sidebar); every page is guarded here and again by the DeskShell's RouteGuard.
          {
            element: <DeskShell />,
            children: [
              { path: '/desk', element: <RouteGuard><TodayPage /></RouteGuard> },
              { path: '/desk/bookings', element: <RouteGuard><DeskBookingsPage /></RouteGuard> },
              { path: '/desk/units', element: <RouteGuard><DeskUnitsPage /></RouteGuard> },
              { path: '/desk/guests', element: <RouteGuard><DeskGuestsPage /></RouteGuard> },
            ],
          },
          {
            element: <AppShell />,
            children: [
          { path: '/', element: <HomeRoute /> },
          { path: '/reservations', element: <ReservationsPage /> },
          { path: '/calendar', element: <CalendarPage /> },
          { path: '/leads', element: <LeadsPage /> },
          { path: '/guests', element: <GuestsPage /> },
          { path: '/housekeeping', element: <HousekeepingDashboardPage /> },
          { path: '/housekeeping/all', element: <HousekeepingPage /> },
          { path: '/maintenance', element: <MaintenanceDashboardPage /> },
          { path: '/maintenance/all', element: <MaintenancePage /> },
          { path: '/properties', element: <PropertiesPage /> },
          { path: '/rooms', element: <RoomsPage /> },
          { path: '/pricing', element: <PricingPage /> },
          { path: '/users', element: <UsersPage /> },
          { path: '/expenses', element: <ExpensesPage /> },
          { path: '/reports', element: <ReportsPage /> },
          { path: '/owners', element: <OwnerStatementsPage /> },
          { path: '/operations', element: <OperationalCockpitPage /> },
          { path: '/marketing', element: <MarketingPage /> },
          { path: '/invoices', element: <InvoicesPage /> },
          { path: '/payments', element: <PaymentsPage /> },
          { path: '/operating-expenses', element: <OperatingExpensesPage /> },
          { path: '/payroll', element: <PayrollPage /> },
          { path: '/finance', element: <FinanceCockpitPage /> },
          { path: '/files', element: <FilesPage /> },
          { path: '/settings', element: <SettingsPage /> },
            ],
          },
        ],
      },
    ],
  },
  // (Re-test 3) A natural guess at the address; it fell through to the cockpit.
  { path: '/owner-statements', element: <Navigate to="/owners" replace /> },
  { path: '*', element: <Navigate to="/" replace /> },
]);
