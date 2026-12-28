import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { CheckOutButton } from '@/features/cockpit/CheckOutButton';
import { useCheckIn } from '@/features/cockpit/hooks';
import { BookingRow } from '@/features/desk/BookingRow';
import { useDeskPanels } from '@/features/desk/panels';
import { dayLabel } from '@/features/desk/util';
import { MAX_ANSWERS, type GroupAnswer, type NeedsAnswerRow } from '@/lib/api/stays';
import { formatMoney } from '@/lib/utils/money';
import { useAuthStore } from '@/store/auth';

/** A backlog must not bury the day: this many, then the rest on request. */
const ASKED_AT_FIRST = 5;

export interface GroupQuestion {
  answer: GroupAnswer;
  bookings: NeedsAnswerRow[];
}

interface Props {
  rows: NeedsAnswerRow[];
  ticked: string[];
  onTick: (ids: string[]) => void;
  /** Several ticked, one answer pressed: the page opens the box that checks and confirms it. */
  onAskTogether: (question: GroupQuestion) => void;
}

/**
 * (091) Bookings the day has overtaken. The app asks rather than guesses: a missed arrival, a whole
 * stay nobody recorded, a guest past their leaving day. Each answer opens the booking on that one
 * question; only an unpaid no-show is ever closed for them, and the line says when.
 *
 * (Group answers) Several can be ticked and answered together — never a guest still in the unit, who
 * has to be checked out on their own. "Tick all" takes only stays that are over: it must not sweep in
 * someone who may still arrive.
 */
export function NeedsAnswerList({ rows, ticked, onTick, onAskTogether }: Props) {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const { openBooking } = useDeskPanels();
  const checkIn = useCheckIn();
  const canAnswer = hasPerm('reservations.update');
  const [showAll, setShowAll] = useState(false);

  const old = rows.filter((r) => r.question === 'PAST_STAY');
  const tickable = rows.filter((r) => r.question !== 'STILL_IN');
  const canTick = canAnswer && tickable.length > 1;
  // Read off the live list: one that somebody else has just answered is no longer ticked.
  const picked = tickable.filter((r) => ticked.includes(r.id));
  const full = picked.length >= MAX_ANSWERS;

  function tickAll() {
    if (picked.length > 0) return onTick([]);
    onTick(old.slice(0, MAX_ANSWERS).map((r) => r.id));
    // Nothing is ticked out of sight.
    setShowAll(true);
  }
  const toggle = (id: string) => onTick(ticked.includes(id) ? ticked.filter((x) => x !== id) : [...ticked, id]);

  return (
    <>
      {canTick && (
        <div className="sticky -top-5 z-10 flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-cream px-1 py-2 md:-top-7">
          <label className="flex cursor-pointer items-center gap-3 text-sm text-char">
            <input type="checkbox" className="h-5 w-5 accent-forest" checked={picked.length > 0} disabled={picked.length === 0 && old.length === 0} onChange={tickAll} />
            {picked.length > 0
              ? `${picked.length} ticked`
              : old.length === 0
                ? 'Tick the ones with the same answer'
                : old.length > MAX_ANSWERS
                ? `Tick the first ${MAX_ANSWERS} stays that are over`
                : `Tick all ${old.length} stays that are over`}
          </label>
          {picked.length > 0 && (
            <div className="ml-auto flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => onAskTogether({ answer: 'NO_SHOW', bookings: picked })}>
                None of them came
              </Button>
              <Button size="sm" variant="primary" onClick={() => onAskTogether({ answer: 'STAYED', bookings: picked })}>
                They all stayed
              </Button>
            </div>
          )}
        </div>
      )}
      {(showAll ? rows : rows.slice(0, ASKED_AT_FIRST)).map((r) => (
        <BookingRow
          key={r.id}
          booking={r}
          lead={
            canTick && r.question !== 'STILL_IN' ? (
              <input
                type="checkbox"
                className="h-5 w-5 cursor-pointer accent-forest"
                aria-label={`Tick ${r.guest_name}, ${r.room_code}`}
                checked={ticked.includes(r.id)}
                disabled={full && !ticked.includes(r.id)}
                onChange={() => toggle(r.id)}
              />
            ) : undefined
          }
          note={noteFor(r)}
          action={
            r.question === 'STILL_IN' ? (
              r.occupancy_id && hasPerm('checkins.update') ? (
                <>
                  {canAnswer && (
                    <Button size="sm" variant="outline" onClick={() => openBooking(r.id, 'change')}>
                      Staying longer
                    </Button>
                  )}
                  <CheckOutButton occupancyId={r.occupancy_id} guestName={r.guest_name} onTakePayment={() => openBooking(r.id, 'pay')} />
                </>
              ) : undefined
            ) : canAnswer ? (
              <>
                <Button size="sm" variant="outline" onClick={() => openBooking(r.id, 'noshow')}>
                  Never came
                </Button>
                {r.question === 'PAST_STAY' ? (
                  <Button size="sm" variant="primary" onClick={() => openBooking(r.id, 'stayed')}>
                    They stayed
                  </Button>
                ) : (
                  hasPerm('checkins.create') && (
                    <Button size="sm" variant="primary" disabled={checkIn.isPending} onClick={() => checkIn.mutate(r.id)}>
                      They’re here
                    </Button>
                  )
                )}
              </>
            ) : undefined
          }
        />
      ))}
      {rows.length > ASKED_AT_FIRST && (
        <Button variant="ghost" className="mt-2" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Show fewer' : `Show all ${rows.length}`}
        </Button>
      )}
    </>
  );
}

function noteFor(r: NeedsAnswerRow): string {
  const days = `${r.days_late} day${r.days_late === 1 ? '' : 's'}`;
  const parts = [
    r.question === 'STILL_IN'
      ? `Should have left ${days} ago — still here?`
      : r.question === 'PAST_STAY'
        ? 'This stay is over. Did they come?'
        : `Was due ${days} ago. Did they arrive?`,
  ];
  if (r.question !== 'STILL_IN' && r.paid_amount > 0) parts.push(`${formatMoney(r.paid_amount)} paid`);
  if (r.closes_on) parts.push(`Closes by itself on ${dayLabel(r.closes_on)} if nobody answers`);
  return parts.join(' · ');
}
