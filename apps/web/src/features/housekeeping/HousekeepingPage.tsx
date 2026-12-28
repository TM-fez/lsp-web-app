import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { EmptyState } from '@/components/ui/empty-state';
import { cn } from '@/lib/utils/cn';
import { useAuthStore } from '@/store/auth';
import { useRooms } from '@/features/rooms/hooks';
import { housekeepingTone, roomStatusTone } from '@/features/cockpit/status';
import { UnitExtrasButton } from '@/features/stays/UnitExtrasButton';
import { useTurn, useTurnaround } from './hooks';
import { ChecklistDialog, ManageChecklistDialog } from './ChecklistDialog';
import { nextAction, actionLabel, canDoAction, formatMinutes, hkLabel, HK_STATUSES } from './util';
import type { HousekeepingStatus, Room } from '@/types';

/** What the list shows: everything still to do, every unit, or one stage. */
type Show = 'TODO' | 'ALL' | HousekeepingStatus;

// The four stages in the order the work happens. Each tile is also the filter for its stage.
const STAGES: { key: HousekeepingStatus; label: string; hint: string }[] = [
  { key: 'DIRTY', label: 'To clean', hint: 'Awaiting a cleaner' },
  { key: 'CLEANING', label: 'In progress', hint: 'Being cleaned now' },
  { key: 'INSPECTED', label: 'Awaiting sign-off', hint: 'Cleaned, needs a check' },
  { key: 'READY', label: 'Ready', hint: 'Good to sell' },
];

// Number colour per state, matching the Badge tones (see cockpit/status).
const toneText: Record<string, string> = {
  rose: 'text-rose-700',
  amber: 'text-amber-700',
  blue: 'text-blue-700',
  green: 'text-emerald-700',
};

const statusLabel = (s: string) => s.replace(/_/g, ' ').toLowerCase();

/** Why there is no button: whose turn it is next. */
function waitingFor(status: HousekeepingStatus): string {
  if (status === 'INSPECTED') return 'Awaiting sign-off';
  return status === 'CLEANING' ? 'Awaiting inspection' : 'View only';
}

/**
 * (2026-12) The one Cleaning screen. It replaced a summary (first eight units, no checklist) and a
 * separate "full queue" (every unit, no cash or extras) — people went back and forth between them.
 * It opens on what is still to do; the tiles and "All units" widen or narrow the same list. The
 * tablet board stays its own full-screen view.
 */
export function HousekeepingPage() {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const { data: rooms, isLoading, isError, refetch } = useRooms();
  const { data: turnaround } = useTurnaround(30);
  const turn = useTurn();

  // `/housekeeping/all`, the old full queue, arrives here as `?show=all`.
  const [params] = useSearchParams();
  const [show, setShow] = useState<Show>(params.get('show') === 'all' ? 'ALL' : 'TODO');
  const [search, setSearch] = useState('');
  const [checklistRoom, setChecklistRoom] = useState<Room | null>(null);
  const [manageOpen, setManageOpen] = useState(false);

  const counts = useMemo(() => {
    const c: Record<HousekeepingStatus, number> = { DIRTY: 0, CLEANING: 0, INSPECTED: 0, READY: 0 };
    (rooms ?? []).forEach((r) => {
      c[r.housekeeping_status] += 1;
    });
    return c;
  }, [rooms]);
  const total = rooms?.length ?? 0;
  const toDo = total - counts.READY;

  // Dirty first and ready last, then by unit code.
  const listed = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rooms ?? [])
      .filter((r) => {
        if (show === 'TODO' && r.housekeeping_status === 'READY') return false;
        if (show !== 'TODO' && show !== 'ALL' && r.housekeeping_status !== show) return false;
        return !q || r.code.toLowerCase().includes(q) || r.name.toLowerCase().includes(q);
      })
      .sort(
        (a, b) =>
          HK_STATUSES.indexOf(a.housekeeping_status) - HK_STATUSES.indexOf(b.housekeeping_status) ||
          a.code.localeCompare(b.code, undefined, { numeric: true }),
      );
  }, [rooms, search, show]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl text-ink">Cleaning</h1>
          <p className="text-sm text-slate-500">
            {!rooms
              ? 'Track every unit from dirty to ready'
              : toDo === 0
                ? `All ${total} units are ready ✨`
                : `${toDo} of ${total} units need attention`}
          </p>
          {turnaround && turnaround.completed > 0 && turnaround.avg_minutes != null && (
            <p className="mt-0.5 text-xs text-slate-400">
              Avg turnaround {formatMinutes(turnaround.avg_minutes)} across {turnaround.completed} turn
              {turnaround.completed === 1 ? '' : 's'} (last {turnaround.days} days)
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Link to="/housekeeping/board" className={buttonVariants({ variant: 'outline' })}>
            Tablet board
          </Link>
          {hasPerm('housekeeping.signoff') && (
            <Button variant="outline" onClick={() => setManageOpen(true)}>
              Edit checklist
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner className="h-6 w-6" />
        </div>
      ) : isError ? (
        <EmptyState
          title="Couldn’t load cleaning"
          description="The server didn’t respond. Check the internet here, then try again."
          action={
            <Button variant="outline" onClick={() => refetch()}>
              Retry
            </Button>
          }
        />
      ) : total === 0 ? (
        <EmptyState
          icon={<Sparkles className="h-8 w-8" />}
          title="No units to clean yet"
          description="Add units under Units → All units first. Every checkout then queues its unit here for the clean → inspect → ready turn."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {STAGES.map((s) => (
              <button
                key={s.key}
                type="button"
                aria-pressed={show === s.key}
                onClick={() => setShow(show === s.key ? 'TODO' : s.key)}
                className={cn(
                  'rounded-xl border bg-white p-4 text-left transition-colors',
                  show === s.key ? 'border-ink ring-1 ring-ink' : 'border-slate-200 hover:border-ink',
                )}
              >
                <div className="text-xs uppercase tracking-wide text-slate-400">{s.label}</div>
                <div className={cn('mt-1 text-3xl font-semibold', toneText[housekeepingTone[s.key]])}>{counts[s.key]}</div>
                <div className="mt-1 text-xs text-slate-500">{s.hint}</div>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ShowChip label="Still to do" count={toDo} active={show === 'TODO'} onClick={() => setShow('TODO')} />
            <ShowChip label="All units" count={total} active={show === 'ALL'} onClick={() => setShow('ALL')} />
            <Input
              placeholder="Search unit code or name"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full sm:ml-auto sm:w-64"
            />
          </div>

          {listed.length === 0 ? (
            show === 'TODO' && !search.trim() ? (
              <EmptyState
                icon={<Sparkles className="h-8 w-8" />}
                title="Every unit is ready ✨"
                description="Nothing needs cleaning right now. New checkouts appear here automatically."
              />
            ) : (
              <EmptyState
                title="No unit matches"
                description="No unit fits this search or stage right now. Clear the search or choose “All units” to see every unit."
              />
            )
          ) : (
            <ul className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              {listed.map((room) => {
                const action = nextAction[room.housekeeping_status];
                const pending = turn.isPending && turn.variables?.roomId === room.id;
                return (
                  <li
                    key={room.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-50 px-4 py-3 last:border-0 hover:bg-slate-50/60"
                  >
                    <div className="min-w-0 flex-1 basis-32">
                      <div className="font-medium text-slate-900">{room.code}</div>
                      <div className="truncate text-xs text-slate-500">{room.name}</div>
                    </div>
                    <div className="flex items-center gap-2 sm:w-52">
                      <Badge tone={housekeepingTone[room.housekeeping_status]}>{hkLabel(room.housekeeping_status)}</Badge>
                      <Badge tone={roomStatusTone[room.status]}>{statusLabel(room.status)}</Badge>
                    </div>
                    <div className="flex w-full flex-wrap items-center gap-2 lg:w-[26rem] lg:justify-end">
                      {pending && <Spinner className="h-4 w-4 text-slate-400" />}
                      <UnitExtrasButton roomId={room.id} roomCode={room.code} />
                      {room.housekeeping_status === 'CLEANING' && (
                        <Button variant="outline" onClick={() => setChecklistRoom(room)}>
                          Checklist
                        </Button>
                      )}
                      {action == null ? (
                        <span className="text-xs text-emerald-600">Ready ✨</span>
                      ) : canDoAction(action, hasPerm) ? (
                        <Button variant="primary" disabled={pending} onClick={() => turn.mutate({ roomId: room.id, action })}>
                          {actionLabel[action]}
                        </Button>
                      ) : (
                        <span className="text-xs text-slate-500">{waitingFor(room.housekeeping_status)}</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <ChecklistDialog room={checklistRoom} onClose={() => setChecklistRoom(null)} />
      <ManageChecklistDialog open={manageOpen} onOpenChange={setManageOpen} />
    </div>
  );
}

interface ShowChipProps {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}

function ShowChip({ label, count, active, onClick }: ShowChipProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'rounded-full border px-3 py-1 text-[12px]',
        active ? 'border-ink bg-ink text-cream' : 'border-line-2 bg-paper text-char hover:border-ink',
      )}
    >
      {label} <span className="opacity-60">{count}</span>
    </button>
  );
}
