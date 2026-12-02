import { useMemo, useState } from 'react';
import { BedDouble, RotateCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { EmptyState } from '@/components/ui/empty-state';
import { cn } from '@/lib/utils/cn';
import { useCockpitBoard } from '@/features/cockpit/hooks';
import {
  countForFilter,
  groupUnits,
  matchesFilter,
  matchesQuery,
  summarize,
  type UnitFilter,
} from '@/features/cockpit/board';
import type { CockpitUnit } from '@/types';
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
    return `${u.guest_name ?? 'Guest'}${u.check_out_date ? ` · leaves ${dayLabel(u.check_out_date)}` : ''}`;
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

/**
 * (Desk) Units — every unit as a tile you can tap. Unlike the classic board, where only a free
 * and clean unit did anything, every tile opens the unit's card: who is in it, the cleaning step
 * it is waiting for, who comes next, and "report a problem".
 */
export function UnitsPage() {
  const { openUnit } = useDeskPanels();
  const board = useCockpitBoard();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<UnitFilter>('ALL');

  const units = useMemo(() => board.data?.units ?? [], [board.data]);
  const summary = useMemo(() => summarize(units), [units]);
  const groups = useMemo(
    () => groupUnits(units.filter((u) => matchesFilter(u, filter) && matchesQuery(u, query))),
    [units, filter, query],
  );

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="font-display text-4xl text-ink">Units</h1>
        <p className="text-sm text-slate-500">
          {summary.available} free · {summary.occupied} with guests · {summary.needsCleaning} need cleaning ·{' '}
          {summary.outOfAction} out of action. Tap a unit to see everything about it.
        </p>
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

      {board.isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner className="h-6 w-6" />
        </div>
      ) : board.isError ? (
        <EmptyState
          title="Units didn’t load"
          description="The connection to the server dropped. Check the internet here, then try again."
          action={
            <Button variant="outline" onClick={() => board.refetch()}>
              <RotateCw className="h-4 w-4" /> Try again
            </Button>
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
                  <span className="truncate text-[12px] opacity-80">{tileLine(u)}</span>
                </button>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
