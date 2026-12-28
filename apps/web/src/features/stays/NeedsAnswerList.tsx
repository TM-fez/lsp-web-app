import { Button } from '@/components/ui/button';
import { CheckOutButton } from '@/features/cockpit/CheckOutButton';
import { useCheckIn } from '@/features/cockpit/hooks';
import { BookingRow } from '@/features/desk/BookingRow';
import { useDeskPanels } from '@/features/desk/panels';
import { dayLabel } from '@/features/desk/util';
import type { NeedsAnswerRow } from '@/lib/api/stays';
import { formatMoney } from '@/lib/utils/money';
import { useAuthStore } from '@/store/auth';

interface Props {
  rows: NeedsAnswerRow[];
  /** Set while several are being answered at once: tick boxes replace each line’s own buttons. */
  ticks?: { ids: string[]; disabled: boolean; toggle: (id: string) => void };
}

/**
 * (091) Bookings the day has overtaken. The app asks rather than guesses: a missed arrival, a whole
 * stay nobody recorded, a guest past their leaving day. Each answer opens the booking on that one
 * question; only an unpaid no-show is ever closed for them, and the line says when.
 */
export function NeedsAnswerList({ rows, ticks }: Props) {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const { openBooking } = useDeskPanels();
  const checkIn = useCheckIn();
  const canAnswer = hasPerm('reservations.update');

  return (
    <>
      {rows.map((r) => (
        <BookingRow
          key={r.id}
          booking={r}
          note={noteFor(r)}
          lead={
            ticks && (
              <label className="flex cursor-pointer items-center px-2">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-forest"
                  aria-label={`Tick ${r.guest_name}, ${r.room_code}`}
                  checked={ticks.ids.includes(r.id)}
                  disabled={ticks.disabled}
                  onChange={() => ticks.toggle(r.id)}
                />
              </label>
            )
          }
          action={
            ticks ? undefined : r.question === 'STILL_IN' ? (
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
