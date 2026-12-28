import { useMemo, useState } from 'react';
import { BedDouble, Plus, RotateCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { EmptyState } from '@/components/ui/empty-state';
import { cn } from '@/lib/utils/cn';
import { useAuthStore } from '@/store/auth';
import { RoomFormDrawer } from '@/features/rooms/RoomFormDrawer';
import {
  countForFilter,
  groupUnits,
  matchesFilter,
  matchesQuery,
  summarize,
  type UnitFilter,
} from '@/features/cockpit/board';
import type { CockpitUnit } from '@/types';
import { useUnits, type UnitRow } from './hooks';
import { useDeskPanels } from './panels';
import { dayLabel } from './util';

const FILTERS: { key: UnitFilter; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'AVAILABLE', label: 'Free' },
  { key: 'OCCUPIED', label: 'Guest staying' },
  { key: 'NEEDS_CLEANING', label: 'Needs cleaning' },
  { key: 'MAINTENANCE', label: 'Under repair' },
  { key: 'OUT_OF_SERVICE', label: 'Out of service' },
];

/** The tile's one line of plain words: who is in it, or what it is waiting for. */
function tileLine(u: CockpitUnit): string {
  if (u.status === 'OCCUPIED') {
    return `${u.guest_name ?? 'Guest staying'}${u.check_out_date ? ` · leaves ${dayLabel(u.check_out_date)}` : ''}`;
  }
  if (u.status === 'MAINTENANCE') return 'Under repair';
  if (u.status === 'OUT_OF_SERVICE') return 'Out of service';
  if (u.housekeeping_status !== 'READY') return `Free · ${u.housekeeping_status.toLowerCase()}`;
  return 'Free · ready';
}

function tileClass(u: CockpitUnit): string {
  if (u.status === 'OCCUPIED') return 'border-ink bg-ink text-cream';
  if (u.status === 'MAINTENANCE' || u.status === 'OUT_OF_SERVICE') return 'border-terra bg-paper text-terra';
  if (u.housekeeping_status !== 'READY') return 'border-dashed border-line-2 bg-cream-2 text-ink';
  return 'border-line bg-paper text-ink hover:border-ink';
}

/** What kind of unit it is, and whose — so the list can be scanned without opening each card. */
function tileDetails(u: UnitRow): string {
  const type = u.type.charAt(0) + u.type.slice(1).toLowerCase();
  const landlord = u.room?.ownership === 'LANDLORD' ? ` · ${u.room.landlord_name ?? 'Landlord'}` : '';
  return `${type} · sleeps ${u.capacity}${landlord}`;
}

/**
 * (Desk) The one list of units — every unit as a tile you can tap. The tile opens the unit's card:
 * who is in it, the cleaning step it is waiting for, who comes next, "report a problem", and (for
 * those who manage units) closing it, reopening it and editing its details.
 */
export function UnitsPage() {
  const { openUnit } = useDeskPanels();
  const canCreate = useAuthStore((s) => s.hasPerm)('rooms.create');
  const { units, isLoading, isError, refetch } = useUnits();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<UnitFilter>('ALL');

  const summary = useMemo(() => summarize(units), [units]);
  const groups = useMemo(
    () => groupUnits(units.filter((u) => matchesFilter(u, filter) && matchesQuery(u, query))),
    [units, filter, query],
  );

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl text-ink">All units</h1>
          <p className="text-sm text-slate-500">
            {summary.available} free · {summary.occupied} with guests · {summary.needsCleaning} need cleaning ·{' '}
            {summary.outOfAction} out of action. Tap a unit to see everything about it.
          </p>
        </div>
        {canCreate && (
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" /> Add unit
          </Button>
        )}
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
          <Input
            placeholder="Search unit or guest"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-8"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={cn(
                'rounded-full border px-3 py-1 text-[12px]',
                filter === f.key ? 'border-ink bg-ink text-cream' : 'border-line-2 bg-paper text-char hover:border-ink',
              )}
            >
              {f.label} <span className="opacity-60">{countForFilter(summary, f.key)}</span>
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner className="h-6 w-6" />
        </div>
      ) : isError ? (
        <EmptyState
          title="Units didn’t load"
          description="The connection to the server dropped. Check the internet here, then try again."
          action={
            <Button variant="outline" onClick={() => refetch()}>
              <RotateCw className="h-4 w-4" /> Try again
            </Button>
          }
        />
      ) : units.length === 0 ? (
        <EmptyState
          icon={<BedDouble className="h-8 w-8" />}
          title="No units yet"
          description={
            canCreate
              ? 'Add your first unit so it can be priced, booked and cleaned.'
              : 'Units show here once an admin adds them to this property.'
          }
          action={
            canCreate ? (
              <Button variant="primary" onClick={() => setAdding(true)}>
                <Plus className="h-4 w-4" /> Add your first unit
              </Button>
            ) : undefined
          }
        />
      ) : groups.length === 0 ? (
        <EmptyState
          icon={<BedDouble className="h-8 w-8" />}
          title="No unit matches"
          description="No unit fits this search or filter right now. Clear the search or choose “All” to see every unit."
        />
      ) : (
        groups.map((g) => (
          <section key={g.label}>
            <h2 className="mb-2 text-[11px] uppercase tracking-[0.2em] text-muted">{g.label}</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
              {g.units.map((u) => (
                <button
                  key={u.room_id}
                  type="button"
                  onClick={() => openUnit(u.room_id)}
                  className={cn('flex min-h-20 flex-col justify-between rounded-md border p-3 text-left transition-colors', tileClass(u))}
                >
                  <span className="font-display text-xl">{u.code}</span>
                  {u.name !== u.code && <span className="w-full truncate text-[12px]">{u.name}</span>}
                  <span className="mt-1 line-clamp-2 text-[12px] opacity-80">{tileLine(u)}</span>
                  <span className="w-full truncate text-[11px] opacity-70">{tileDetails(u)}</span>
                </button>
              ))}
            </div>
          </section>
        ))
      )}

      <RoomFormDrawer open={adding} onOpenChange={setAdding} />
    </div>
  );
}
