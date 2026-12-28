import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CalendarPlus, CheckCircle2, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { EmptyState } from '@/components/ui/empty-state';
import { useAuthStore } from '@/store/auth';
import { todayISO } from '@/lib/utils/date';
import { ActivityFeed } from '@/features/cockpit/ActivityFeed';
import { CheckOutButton } from '@/features/cockpit/CheckOutButton';
import { useCheckIn, useCockpitBoard, useHousekeepingTransition } from '@/features/cockpit/hooks';
import { housekeepingTone, taskActionLabel } from '@/features/cockpit/status';
import { summarize } from '@/features/cockpit/board';
import type { HousekeepingAction } from '@/lib/api/housekeeping';
import type { CockpitGuestCard, HousekeepingTaskStatus, Reservation } from '@/types';
import { GroupAnswerDrawer } from '@/features/stays/GroupAnswerDrawer';
import { NeedsAnswerList, type GroupQuestion } from '@/features/stays/NeedsAnswerList';
import { useNeedsAnswer } from '@/features/stays/hooks';
import { useCashBoard } from '@/features/cash/hooks';
import { formatMoney } from '@/lib/utils/money';
import { useLiveBookings } from './hooks';
import { useDeskPanels } from './panels';
import { BookingRow } from './BookingRow';
import { daysBetween, dayLabel, greeting } from './util';

const NEXT_CLEAN_STEP: Record<Exclude<HousekeepingTaskStatus, 'DONE'>, HousekeepingAction> = {
  OPEN: 'start',
  CLEANING: 'inspect',
  INSPECTED: 'ready',
};

/** The cockpit's guest card in the shape every Desk booking row takes. */
function asBooking(c: CockpitGuestCard): Pick<
  Reservation,
  'id' | 'contact_id' | 'guest_name' | 'room_code' | 'room_name' | 'check_in_date' | 'check_out_date' | 'status' | 'source'
> {
  return {
    id: c.reservation_id,
    contact_id: c.contact_id,
    guest_name: c.guest_name,
    room_code: c.room_code,
    room_name: c.room_name,
    check_in_date: c.check_in_date,
    check_out_date: c.check_out_date,
    status: c.status,
    source: c.source,
  };
}

function lateNote(days: number, what: string): string | undefined {
  return days > 0 ? `${what} ${days} day${days === 1 ? '' : 's'} ago` : undefined;
}

/**
 * (Desk) Today — the front desk's day, in the order it happens.
 *
 * The classic cockpit shows the house; this shows the WORK. Guests leaving first (their units
 * have to be turned before anyone can arrive), then the units being got ready, then arrivals,
 * then what came in from the website. Each line carries the one button it needs, and tapping
 * anything else on it opens that booking, guest or unit in place. It re-reads the server every
 * 20 s, so a unit marked clean on the housekeeping tablet turns "ready" here on its own.
 */
export function TodayPage() {
  const user = useAuthStore((s) => s.user);
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const { newBooking, openBooking, openUnit } = useDeskPanels();
  const board = useCockpitBoard();
  const website = useLiveBookings({ status: 'PENDING', source: 'WEBSITE' }, hasPerm('reservations.read'));
  const [ticked, setTicked] = useState<string[]>([]);
  const [group, setGroup] = useState<GroupQuestion | null>(null);
  const answers = useNeedsAnswer(hasPerm('reservations.read'));
  const cash = useCashBoard(hasPerm('cash.take'));
  const checkIn = useCheckIn();
  const clean = useHousekeepingTransition();

  if (board.isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  if (board.isError || !board.data) {
    return (
      <EmptyState
        title="Today’s list didn’t load"
        description="The connection to the server dropped. Check the internet here, then try again."
        action={
          <Button variant="outline" onClick={() => board.refetch()}>
            <RotateCw className="h-4 w-4" /> Try again
          </Button>
        }
      />
    );
  }

  const data = board.data;
  const today = data.date ?? todayISO();
  const summary = summarize(data.units);
  const unitById = new Map(data.units.map((u) => [u.room_id, u]));
  const waiting = website.data?.data ?? [];
  const offSale = data.units.filter((u) => u.status === 'MAINTENANCE' || u.status === 'OUT_OF_SERVICE');
  const canCheckIn = hasPerm('checkins.create');
  const canCheckOut = hasPerm('checkins.update');
  const canClean = hasPerm('housekeeping.update');
  // Asked once: a booking under "Needs an answer" is not also an arrival or a departure of today.
  const asked = answers.data ?? [];
  const askedIds = new Set(asked.map((r) => r.id));
  const departures = data.departures.filter((c) => !askedIds.has(c.reservation_id));
  const arrivals = data.arrivals.filter((c) => !askedIds.has(c.reservation_id));
  const holding = (cash.data?.in_hand ?? []).find((h) => h.user_id === user?.id)?.amount ?? 0;
  const toDo = asked.length + departures.length + data.housekeeping_queue.length + arrivals.length + waiting.length;

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] uppercase tracking-[0.24em] text-muted">{dayLabel(today)} · Gaborone</div>
          <h1 className="font-display text-4xl text-ink">
            {greeting()}
            {user?.name ? `, ${user.name.split(' ')[0]}` : ''}.
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {toDo === 0
              ? 'Nothing is waiting on you right now.'
              : `${toDo} thing${toDo === 1 ? '' : 's'} to do today · ${summary.occupied} of ${summary.total} units occupied · updates by itself`}
          </p>
        </div>
        {hasPerm('reservations.create') && (
          <Button variant="primary" size="lg" onClick={() => newBooking()}>
            <CalendarPlus className="h-4 w-4" /> New booking
          </Button>
        )}
      </header>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        <div className="flex flex-col gap-8 lg:col-span-2">
          {answers.isError && (
            <p className="text-sm text-terra">
              Couldn’t load the bookings that need an answer.{' '}
              <button type="button" className="underline" onClick={() => answers.refetch()}>Try again</button>
            </p>
          )}
          {asked.length > 0 && (
            <Section title="Needs an answer" count={asked.length} empty="" hint="Nobody has told the app what happened to these.">
              <NeedsAnswerList rows={asked} ticked={ticked} onTick={setTicked} onAskTogether={setGroup} />
            </Section>
          )}

          {/* Out here, not in the list: answering the last ones empties the list, and the box that
              holds their Undo must not vanish with it. */}
          {group && (
            <GroupAnswerDrawer
              {...group}
              onClose={(answered) => {
                setGroup(null);
                if (answered) setTicked([]);
              }}
            />
          )}

          <Section
            step="1"
            title="Leaving"
            count={departures.length}
            empty="Nobody is due to leave."
          >
            {departures.map((c) => (
              <BookingRow
                key={c.occupancy_id ?? c.reservation_id}
                booking={asBooking(c)}
                note={lateNote(daysBetween(c.check_out_date, today), 'Was due to leave')}
                action={
                  c.occupancy_id && canCheckOut ? (
                    <CheckOutButton
                      occupancyId={c.occupancy_id}
                      guestName={c.guest_name}
                      onTakePayment={() => openBooking(c.reservation_id, 'pay')}
                    />
                  ) : undefined
                }
              />
            ))}
          </Section>

          <Section
            step="2"
            title="Getting units ready"
            count={data.housekeeping_queue.length}
            empty="Every unit is clean and ready."
          >
            {data.housekeeping_queue.map((t) => {
              const step = t.task_status === 'DONE' ? null : NEXT_CLEAN_STEP[t.task_status];
              const label = taskActionLabel[t.task_status];
              return (
                <div
                  key={t.task_id}
                  onClick={() => openUnit(t.room_id)}
                  className="flex cursor-pointer flex-wrap items-center gap-3 border-b border-line px-1 py-3 last:border-b-0 hover:bg-cream-2/60"
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openUnit(t.room_id);
                    }}
                    className="min-w-0 flex-1 text-left focus-visible:underline focus-visible:outline-none"
                  >
                    <span className="block font-display text-lg text-ink">{t.room_code}</span>
                    <span className="block text-[12px] text-muted">{t.room_name}</span>
                  </button>
                  <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    <Badge tone={housekeepingTone[t.housekeeping_status]}>{t.housekeeping_status.toLowerCase()}</Badge>
                    {step && label && canClean && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={clean.isPending}
                        onClick={() => clean.mutate({ roomId: t.room_id, action: step })}
                      >
                        {label}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </Section>

          <Section step="3" title="Arriving" count={arrivals.length} empty="Nobody else is due to arrive.">
            {arrivals.map((c) => {
              const unit = unitById.get(c.room_id);
              const notReady = unit && unit.housekeeping_status !== 'READY';
              const late = lateNote(daysBetween(c.check_in_date, today), 'Was due');
              return (
                <BookingRow
                  key={c.reservation_id}
                  booking={asBooking(c)}
                  // Said before the button is pressed, not after: the arrival is visible while
                  // the unit is still being cleaned, so staff know to wait or move them.
                  note={[late, notReady ? `${c.room_code} isn’t ready yet — it’s ${unit!.housekeeping_status.toLowerCase()}` : null]
                    .filter(Boolean)
                    .join(' · ') || undefined}
                  action={
                    canCheckIn ? (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={checkIn.isPending}
                        onClick={() => checkIn.mutate(c.reservation_id)}
                      >
                        Check in
                      </Button>
                    ) : undefined
                  }
                />
              );
            })}
          </Section>

          {hasPerm('reservations.read') && (
            <Section
              step="4"
              title="New from the website"
              count={waiting.length}
              empty="No website bookings are waiting."
              hint="Open each one to take a deposit or confirm it — or cancel it to free the unit."
            >
              {waiting.map((r) => (
                <BookingRow key={r.id} booking={r} />
              ))}
            </Section>
          )}

          {toDo === 0 && (
            <div className="flex items-center gap-3 rounded-md border border-line bg-paper p-5 text-sm text-ink">
              <CheckCircle2 className="h-5 w-5 text-forest" />
              All caught up. This list fills in by itself as guests arrive, leave and book.
            </div>
          )}
        </div>

        <aside className="flex flex-col gap-8">
          {holding > 0 && (
            <Link to="/cash" className="rounded-md border border-line bg-paper p-4 text-sm text-ink hover:border-ink">
              You are holding <strong>{formatMoney(holding)}</strong> in cash. Give it to Accounts or a manager to count.
            </Link>
          )}
          <Section title="Staying tonight" count={data.in_house.length} empty="Nobody is staying tonight.">
            {data.in_house.map((c) => (
              <BookingRow key={c.occupancy_id ?? c.reservation_id} booking={asBooking(c)} />
            ))}
          </Section>

          <Section title="Out of action" count={offSale.length} empty="Every unit is open for guests.">
            {offSale.map((u) => (
              <button
                key={u.room_id}
                type="button"
                onClick={() => openUnit(u.room_id)}
                className="flex w-full items-center justify-between border-b border-line px-1 py-3 text-left last:border-b-0 hover:bg-cream-2/60"
              >
                <span className="font-display text-lg text-ink">{u.code}</span>
                <span className="text-[12px] text-terra">
                  {u.status === 'MAINTENANCE' ? 'under repair' : 'out of service'}
                </span>
              </button>
            ))}
          </Section>

          {hasPerm('activity.read') && <ActivityFeed />}
        </aside>
      </div>
    </div>
  );
}

interface SectionProps {
  step?: string;
  title: string;
  count: number;
  empty: string;
  hint?: string;
  children: ReactNode;
}

function Section({ step, title, count, empty, hint, children }: SectionProps) {
  return (
    <section>
      <div className="mb-2 flex items-baseline gap-3 border-b border-ink/80 pb-2">
        {step && <span className="font-display text-sm italic text-terra">{step}</span>}
        <h2 className="font-display text-2xl text-ink">{title}</h2>
        <span className="font-display text-sm italic text-faint">{count}</span>
      </div>
      {hint && count > 0 && <p className="mb-1 text-[12px] text-muted">{hint}</p>}
      {count === 0 ? <p className="py-2 text-sm text-faint">{empty}</p> : <div className="flex flex-col">{children}</div>}
    </section>
  );
}
