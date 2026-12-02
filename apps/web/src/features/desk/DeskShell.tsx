import { useEffect } from 'react';
import { NavLink, Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { BedDouble, CalendarDays, LayoutGrid, LogOut, Sun, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAuthStore } from '@/store/auth';
import { useActivePropertyStore } from '@/store/activeProperty';
import { logout as apiLogout } from '@/lib/api/auth';
import { cn } from '@/lib/utils/cn';
import { Button } from '@/components/ui/button';
import { LifestyleMark } from '@/components/brand/LifestyleMark';
import { PropertySwitcher } from '@/components/layout/PropertySwitcher';
import { NotificationBell } from '@/components/layout/NotificationBell';
import { RouteGuard } from '@/components/layout/RouteGuard';
import { DESK_ITEMS, titleForPath } from '@/components/layout/nav';
import { DeskPanelsProvider } from './DeskPanels';

const ICONS: Record<string, LucideIcon> = {
  '/desk': Sun,
  '/desk/bookings': CalendarDays,
  '/desk/units': BedDouble,
  '/desk/guests': Users,
};

/**
 * (Desk) The frame around the Desk: four places — Today, Bookings, Units, Guests — instead of
 * twenty-four menu items in three workspaces. On a phone the four become a bar along the bottom,
 * where a thumb reaches them. Everything else (invoices, reports, payroll, setup) is one tap away
 * under "Full portal", unchanged, so nothing the business relies on is lost.
 */
export function DeskShell() {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const user = useAuthStore((s) => s.user);
  const clear = useAuthStore((s) => s.clear);
  const clearActiveProperty = useActivePropertyStore((s) => s.clear);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const items = DESK_ITEMS.filter((d) => hasPerm(d.perm));

  useEffect(() => {
    document.title = titleForPath(pathname);
  }, [pathname]);

  async function handleLogout() {
    try {
      await apiLogout();
    } catch {
      // best-effort; clear locally regardless
    }
    clear();
    clearActiveProperty();
    navigate('/login');
  }

  return (
    <DeskPanelsProvider>
      <div className="grain flex h-full flex-col bg-cream">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-line bg-paper px-3 md:px-6">
          <Link to="/desk" className="flex items-center gap-2" title="Today">
            <LifestyleMark className="h-7 w-7" />
            <span className="hidden font-display text-lg text-ink lg:inline">Desk</span>
          </Link>
          <nav className="ml-2 hidden items-center gap-1 md:flex">
            {items.map((d) => (
              <DeskLink key={d.to} to={d.to} label={d.label} icon={ICONS[d.to]} />
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <PropertySwitcher />
            <NotificationBell />
            <Link
              to="/"
              className="hidden h-8 items-center gap-1.5 rounded-md border border-line-2 px-3 text-[12px] text-char hover:bg-cream-2 sm:inline-flex"
              title="Invoices, reports, payroll, setup — everything else"
            >
              <LayoutGrid className="h-3.5 w-3.5" /> Full portal
            </Link>
            <span className="hidden text-sm text-muted xl:inline">{user?.name}</span>
            <Button variant="ghost" size="icon" onClick={handleLogout} title="Log out">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-auto px-4 py-5 pb-24 md:px-8 md:py-7 md:pb-7">
          <div className="mx-auto max-w-6xl">
            <RouteGuard>
              <Outlet />
            </RouteGuard>
          </div>
        </main>

        {/* Phones: the four places along the bottom, plus the way back to the full portal. */}
        <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-paper md:hidden">
          {items.map((d) => {
            const Icon = ICONS[d.to];
            return (
              <NavLink
                key={d.to}
                to={d.to}
                end
                className={({ isActive }) =>
                  cn('flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px]', isActive ? 'text-forest' : 'text-muted')
                }
              >
                <Icon className="h-5 w-5" />
                {d.label}
              </NavLink>
            );
          })}
          <Link to="/" className="flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] text-muted">
            <LayoutGrid className="h-5 w-5" />
            More
          </Link>
        </nav>
      </div>
    </DeskPanelsProvider>
  );
}

function DeskLink({ to, label, icon: Icon }: { to: string; label: string; icon: LucideIcon }) {
  return (
    <NavLink
      to={to}
      end
      className={({ isActive }) =>
        cn(
          'inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm',
          isActive ? 'bg-ink text-cream' : 'text-char hover:bg-cream-2',
        )
      }
    >
      <Icon className="h-4 w-4" />
      {label}
    </NavLink>
  );
}
