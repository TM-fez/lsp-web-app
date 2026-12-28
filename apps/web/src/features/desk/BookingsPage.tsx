import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { CalendarPlus, CalendarX, History, RotateCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { EmptyState } from '@/components/ui/empty-state';
import { useAuthStore } from '@/store/auth';
import { cn } from '@/lib/utils/cn';
import { Pager } from '@/components/ui/pager';
import { Select } from '@/components/ui/select';
import { SOURCES, sourceLabel } from '@/features/reservations/util';
import type { ReservationSource, ReservationStatus } from '@/types';
import { PastStayDrawer } from '@/features/stays/PastStayDrawer';
import { useLiveBookings } from './hooks';
import { useDeskPanels } from './panels';
import { BookingRow } from './BookingRow';
import { useDebounced } from './useDebounced';

type Filter = ReservationStatus | 'PAST' | 'ALL';

/**
 * Past stays goes by the calendar, not by what somebody remembered to press: once the leaving day
 * comes, a booking moves there from Waiting / Confirmed by itself, answered or not.
 */
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'PENDING', label: 'Waiting to confirm' },
  { key: 'CONFIRMED', label: 'Confirmed' },
  { key: 'CHECKED_IN', label: 'Staying now' },
  { key: 'PAST', label: 'Past stays' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'NO_SHOW', label: 'Didn’t arrive' },
  { key: 'BLOCKED', label: 'Booking.com, no guest yet' },
  { key: 'ALL', label: 'All' },
];

/**
 * Bookings — find any stay by guest or unit. The Calendar and Leads are its other two tabs.
 * `/bookings/<id>` (where notifications point) opens that booking over the list.
 */
export function BookingsPage() {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const { newBooking, openBooking } = useDeskPanels();
  const [recording, setRecording] = useState(false);
  const { id } = useParams();
  const navigate = useNavigate();

  // The id leaves the address once the booking is open, so closing it and refreshing the page
  // doesn't open it again.
  useEffect(() => {
    if (!id) return;
    openBooking(id);
    navigate('/bookings', { replace: true });
  }, [id, openBooking, navigate]);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl text-ink">Bookings</h1>
          <p className="text-sm text-slate-500">Find any stay by guest or unit. Calendar in the menu shows the weeks ahead.</p>
        </div>
        {hasPerm('reservations.create') && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setRecording(true)}>
              <History className="h-4 w-4" /> Record a past stay
            </Button>
            <Button variant="primary" onClick={() => newBooking()}>
              <CalendarPlus className="h-4 w-4" /> New booking
            </Button>
          </div>
        )}
      </header>
      {recording && <PastStayDrawer onClose={() => setRecording(false)} />}
      <BookingList />
    </div>
  );
}

function byFilter(f: Filter): { status?: ReservationStatus; stage?: 'past' | 'current' } {
  if (f === 'ALL') return {};
  if (f === 'PAST') return { stage: 'past' };
  return f === 'PENDING' || f === 'CONFIRMED' ? { status: f, stage: 'current' } : { status: f };
}

function BookingList() {
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim(), 300);
  const [status, setStatus] = useState<Filter>('PENDING');
  const [source, setSource] = useState<ReservationSource | 'ALL'>('ALL');
  const [page, setPage] = useState(1);
  // A new search or filter starts from page 1.
  useEffect(() => setPage(1), [term, status, source]);
  const query = useLiveBookings({
    search: term || undefined,
    // A name search looks across every status — "where is Mr Kgosi's booking?" shouldn't
    // depend on guessing whether it was confirmed yet.
    ...(term ? {} : byFilter(status)),
    source: source === 'ALL' ? undefined : source,
    page,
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
        <Select
          aria-label="Where the booking came from"
          value={source}
          onChange={(e) => setSource(e.target.value as ReservationSource | 'ALL')}
          className="max-w-[11rem]"
        >
          <option value="ALL">From anywhere</option>
          {SOURCES.map((s) => (
            <option key={s} value={s}>
              {sourceLabel(s)}
            </option>
          ))}
        </Select>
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
      {query.data && <Pager page={page} limit={query.data.limit} total={query.data.total} onPage={setPage} />}
    </div>
  );
}
