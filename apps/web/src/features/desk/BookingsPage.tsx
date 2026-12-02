import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarPlus, CalendarX, LayoutList, RotateCw, Rows3, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { EmptyState } from '@/components/ui/empty-state';
import { useAuthStore } from '@/store/auth';
import { cn } from '@/lib/utils/cn';
import { CalendarPage } from '@/features/calendar/CalendarPage';
import type { ReservationStatus } from '@/types';
import { useLiveBookings } from './hooks';
import { useDeskPanels } from './panels';
import { BookingRow } from './BookingRow';
import { useDebounced } from './useDebounced';

const FILTERS: { key: ReservationStatus | 'ALL'; label: string }[] = [
  { key: 'PENDING', label: 'Waiting to confirm' },
  { key: 'CONFIRMED', label: 'Confirmed' },
  { key: 'CHECKED_IN', label: 'Staying now' },
  { key: 'CHECKED_OUT', label: 'Left' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'ALL', label: 'All' },
];

/**
 * (Desk) Bookings — one screen, two ways to look: a list to find a booking by name, and the
 * board to see the weeks ahead. The classic portal kept these as two menu items, so staff had to
 * know which screen held the thing they wanted before they could look for it.
 */
export function BookingsPage() {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const { newBooking } = useDeskPanels();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'board' ? 'board' : 'list';
  const setView = (v: 'list' | 'board') => setParams(v === 'board' ? { view: 'board' } : {}, { replace: true });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl text-ink">Bookings</h1>
          <p className="text-sm text-slate-500">Find any stay by guest or unit, or see the weeks ahead on the board.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-md border border-line-2 bg-paper p-0.5">
            <ViewTab active={view === 'list'} onClick={() => setView('list')}>
              <LayoutList className="h-4 w-4" /> List
            </ViewTab>
            <ViewTab active={view === 'board'} onClick={() => setView('board')}>
              <Rows3 className="h-4 w-4" /> Board
            </ViewTab>
          </div>
          {view === 'list' && hasPerm('reservations.create') && (
            <Button variant="primary" onClick={() => newBooking()}>
              <CalendarPlus className="h-4 w-4" /> New booking
            </Button>
          )}
        </div>
      </header>

      {/* The board is the classic calendar as it is — drag to move, tap to open — so nothing
          staff already know how to do there changes. */}
      {view === 'board' ? <CalendarPage /> : <BookingList />}
    </div>
  );
}

function ViewTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded px-3 text-sm',
        active ? 'bg-ink text-cream' : 'text-char hover:bg-cream-2',
      )}
    >
      {children}
    </button>
  );
}

function BookingList() {
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim(), 300);
  const [status, setStatus] = useState<ReservationStatus | 'ALL'>('PENDING');
  const query = useLiveBookings({
    search: term || undefined,
    // A name search looks across every status — "where is Mr Kgosi's booking?" shouldn't
    // depend on guessing whether it was confirmed yet.
    status: term || status === 'ALL' ? undefined : status,
  });
  const rows = query.data?.data ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
          <Input
            placeholder="Search guest or unit"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8"
          />
        </div>
        {!search.trim() && (
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setStatus(f.key)}
                className={cn(
                  'rounded-full border px-3 py-1 text-[12px]',
                  status === f.key ? 'border-ink bg-ink text-cream' : 'border-line-2 bg-paper text-char hover:border-ink',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {query.isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner className="h-6 w-6" />
        </div>
      ) : query.isError ? (
        <EmptyState
          title="Bookings didn’t load"
          description="The connection to the server dropped. Check the internet here, then try again."
          action={
            <Button variant="outline" onClick={() => query.refetch()}>
              <RotateCw className="h-4 w-4" /> Try again
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<CalendarX className="h-8 w-8" />}
          title={search.trim() ? 'No booking matches that search' : 'Nothing here right now'}
          description={
            search.trim()
              ? 'Check the spelling of the guest’s name or the unit code — or clear the search to see every booking.'
              : 'No bookings have this status at the moment. Pick another filter above, or make a new booking.'
          }
        />
      ) : (
        <div className="rounded-md border border-line bg-paper px-3">
          {rows.map((r) => (
            <BookingRow key={r.id} booking={r} />
          ))}
        </div>
      )}
      {(query.data?.total ?? 0) > rows.length && (
        <p className="text-[12px] text-muted">
          Showing the first {rows.length} of {query.data!.total}. Search by name or unit to find an older booking.
        </p>
      )}
    </div>
  );
}
