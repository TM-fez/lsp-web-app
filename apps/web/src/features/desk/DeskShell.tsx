import { useEffect } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useAuthStore } from '@/store/auth';
import { useActivePropertyStore } from '@/store/activeProperty';
import { logout as apiLogout } from '@/lib/api/auth';
import { cn } from '@/lib/utils/cn';
import { Button } from '@/components/ui/button';
import { LifestyleMark } from '@/components/brand/LifestyleMark';
import { PropertySwitcher } from '@/components/layout/PropertySwitcher';
import { NotificationBell } from '@/components/layout/NotificationBell';
import { RouteGuard } from '@/components/layout/RouteGuard';
import { groupsOf, placesFor, titleForPath, whereIs, type Place } from '@/components/layout/nav';
import { DeskPanelsProvider } from './DeskPanels';

/**
 * The one frame around every signed-in screen: up to seven places along the top (along the bottom
 * on a phone or upright tablet, where a thumb reaches them), and the current place's tabs under them. It replaced
 * the sidebar and its Operations / Finance / Admin switch — staff had to know which of three
 * menus held a screen before they could look for it.
 *
 * (2026-12-28) A tab that holds several screens (Money) gets a second, quieter row under it.
 */
export function DeskShell() {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const user = useAuthStore((s) => s.user);
  const clear = useAuthStore((s) => s.clear);
  const clearActiveProperty = useActivePropertyStore((s) => s.clear);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const places = placesFor(hasPerm);
  const here = whereIs(pathname);
  const tabs = places.find((p) => p.id === here?.place.id)?.tabs ?? [];
  const groups = groupsOf(tabs);
  const group = groups.find((g) => g.screens.some((t) => t.to === here?.tab.to));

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
          <Link to="/" className="flex shrink-0 items-center" title="Home">
            <LifestyleMark className="h-7 w-7" />
          </Link>
          <nav aria-label="Main" className="ml-2 hidden items-center gap-1 lg:flex">
            {places.map((p) => (
              <PlaceLink key={p.id} place={p} active={p.id === here?.place.id} />
            ))}
          </nav>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <PropertySwitcher />
            <NotificationBell />
            {/* Everyone's own password lives here, whatever else their role can open. */}
            <Link
              to="/settings"
              title={`My account${user?.name ? ` — ${user.name}` : ''}`}
              aria-label="My account"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-forest text-[11px] tracking-[0.06em] text-cream"
            >
              {initials(user?.name)}
            </Link>
            <Button variant="ghost" size="icon" onClick={handleLogout} title="Log out">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </header>

        {groups.length > 1 && (
          <nav
            aria-label={here!.place.label}
            className="flex shrink-0 gap-4 overflow-x-auto border-b border-line bg-paper px-4 md:gap-5 md:px-8"
          >
            {groups.map((g) => (
              <Link
                key={g.label}
                to={g.screens[0]!.to}
                // "page" only when the link IS this page; with several screens the row below says which.
                aria-current={g !== group ? undefined : g.screens.length > 1 ? 'true' : 'page'}
                className={cn(
                  'whitespace-nowrap border-b-2 py-2.5 text-sm',
                  g === group ? 'border-ink text-ink' : 'border-transparent text-muted hover:text-ink',
                )}
              >
                {g.label}
              </Link>
            ))}
          </nav>
        )}

        {group && group.screens.length > 1 && (
          <nav
            aria-label={`${here!.place.label}: ${group.label}`}
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-cream px-2 py-1.5 md:px-6"
          >
            {group.screens.map((t) => (
              <Link
                key={t.to}
                to={t.to}
                aria-current={t.to === here?.tab.to ? 'page' : undefined}
                className={cn(
                  'whitespace-nowrap rounded-md px-2 py-1.5 text-[13px]',
                  t.to === here?.tab.to ? 'bg-cream-2 text-ink' : 'text-muted hover:text-ink',
                )}
              >
                {t.label}
              </Link>
            ))}
          </nav>
        )}

        <main className="min-h-0 flex-1 overflow-auto px-4 py-5 pb-24 md:px-8 md:py-7 md:pb-24 lg:pb-7">
          <div className="mx-auto max-w-[84rem]">
            <RouteGuard>
              <Outlet />
            </RouteGuard>
          </div>
        </main>

        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-paper lg:hidden">
          {places.map((p) => {
            const Icon = p.icon;
            const active = p.id === here?.place.id;
            return (
              <Link
                key={p.id}
                to={p.tabs[0]!.to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[10px] sm:text-[11px]',
                  active ? 'text-forest' : 'text-muted',
                )}
              >
                <Icon className="h-5 w-5" />
                {p.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </DeskPanelsProvider>
  );
}

function initials(name?: string): string {
  return (name ?? '')
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

function PlaceLink({ place, active }: { place: Place; active: boolean }) {
  const Icon = place.icon;
  return (
    <Link
      to={place.tabs[0]!.to}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-sm xl:px-3',
        active ? 'bg-ink text-cream' : 'text-char hover:bg-cream-2',
      )}
    >
      <Icon className="hidden h-4 w-4 xl:block" />
      {place.label}
    </Link>
  );
}
