import { Navigate } from 'react-router-dom';
import { useAuthStore } from '@/store/auth';
import { TodayPage } from '@/features/desk/TodayPage';
import { NoAccess } from '@/components/layout/RouteGuard';
import { homePathFor } from '@/components/layout/nav';

/**
 * `/` is Today — the first screen after login (owner decision 2026-12; it replaced the Operations
 * cockpit). Anyone whose role can't open it goes to the first screen they can use instead.
 *
 * (Round 4) A role that can open NO screen at all gets the plain "no access" page, not an empty
 * shell whose every request is refused.
 */
export function HomeRoute() {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const home = homePathFor(hasPerm);
  if (home === null) return <NoAccess />;
  return home !== '/' ? <Navigate to={home} replace /> : <TodayPage />;
}
