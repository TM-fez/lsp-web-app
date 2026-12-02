import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LogOut, Menu, Sun } from 'lucide-react';
import { useAuthStore } from '@/store/auth';
import { useActivePropertyStore } from '@/store/activeProperty';
import { Button } from '@/components/ui/button';
import { PropertySwitcher } from './PropertySwitcher';
import { NotificationBell } from './NotificationBell';
import { logout as apiLogout } from '@/lib/api/auth';

function useGaboroneClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(id);
  }, []);
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Gaborone',
  }).format(now);
}

interface Props {
  /** Opens the slide-out menu on phones; the button only shows below `md`. */
  onOpenNav: () => void;
}

export function Topbar({ onOpenNav }: Props) {
  const user = useAuthStore((s) => s.user);
  const clear = useAuthStore((s) => s.clear);
  const clearActiveProperty = useActivePropertyStore((s) => s.clear);
  const navigate = useNavigate();
  const time = useGaboroneClock();
  // (Desk) The way into the day-shaped Desk, for anyone who can open its Today screen.
  const canDesk = useAuthStore((s) => s.hasPerm('cockpit.read'));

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

  const initials = (user?.name ?? '')
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-line bg-cream px-3 md:px-7">
      <div className="flex min-w-0 items-center gap-2">
        <Button variant="ghost" size="icon" onClick={onOpenNav} title="Menu" className="md:hidden">
          <Menu className="h-5 w-5" />
        </Button>
        <PropertySwitcher />
      </div>
      <div className="flex items-center gap-2 md:gap-5">
        <div className="hidden items-center gap-2 text-[11px] uppercase tracking-[0.2em] text-muted sm:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-terra" />
          {time} CAT · Gaborone
        </div>
        {canDesk && (
          <Link
            to="/desk"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-forest px-3 text-[12px] text-cream hover:bg-forest-2"
            title="The front desk, in the order the day happens"
          >
            <Sun className="h-3.5 w-3.5" /> Desk
          </Link>
        )}
        <NotificationBell />
        <div className="flex items-center gap-2 border-l border-line pl-2 md:gap-3 md:pl-5">
          <div className="hidden text-right leading-tight sm:block">
            <div className="text-sm text-ink">{user?.name}</div>
            <div className="text-[10px] uppercase tracking-[0.18em] text-muted">{user?.role}</div>
          </div>
          <div className="hidden h-9 w-9 items-center justify-center rounded-full bg-forest text-[11px] tracking-[0.06em] text-cream sm:flex">
            {initials}
          </div>
          <Button variant="ghost" size="icon" onClick={handleLogout} title="Log out">
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </header>
  );
}
