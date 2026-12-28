import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { moneyBadge, nights, sourceLabel, stayStatus } from '@/features/reservations/util';
import type { Reservation } from '@/types';
import { useDeskPanels } from './panels';
import { dayLabel } from './util';

interface Props {
  booking: Pick<
    Reservation,
    'id' | 'contact_id' | 'guest_name' | 'room_code' | 'room_name' | 'check_in_date' | 'check_out_date' | 'status' | 'source'
  > &
    Partial<Pick<Reservation, 'folio_total_amount' | 'paid_amount'>>;
  /** Hide the guest's name — on a guest's own card it says nothing new. */
  hideGuest?: boolean;
  /** A button for the one thing this booking needs next (check in, check out…). */
  action?: ReactNode;
  /** A short note in terra under the dates — "2 days late", "website booking". */
  note?: string;
  /** A tick box in front of the line, for lists where several can be answered at once. */
  lead?: ReactNode;
}

/**
 * (Desk) One booking, one line, everywhere on the Desk. The whole row opens the booking; the
 * guest's name opens the guest. Every list the front desk reads is built from this row, so a
 * booking looks and behaves the same whether it was found on Today, in Bookings or on a card.
 */
export function BookingRow({ booking, hideGuest, action, note, lead }: Props) {
  const { openBooking, openGuest } = useDeskPanels();
  const status = stayStatus(booking);
  const money = moneyBadge(booking);
  const n = nights(booking.check_in_date, booking.check_out_date);
  return (
    // The whole line opens the booking for a mouse or a finger; for a keyboard and a screen
    // reader the dates are the "open booking" button. Not one big role="button": that nested the
    // Check in / guest buttons inside another button, so they were announced as part of it.
    <div
      onClick={() => openBooking(booking.id)}
      className="group flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-1 py-3 last:border-b-0 hover:bg-cream-2/60"
    >
      {lead && (
        <div className="flex items-center" onClick={(e) => e.stopPropagation()}>
          {lead}
        </div>
      )}
      {/* Wide enough for a name: on a phone the badges drop under it instead of squeezing it. */}
      <div className="min-w-44 flex-1">
        {!hideGuest && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openGuest(booking.contact_id);
            }}
            className="max-w-full truncate text-left font-display text-lg text-ink underline-offset-4 hover:underline"
            title="Open this guest"
          >
            {booking.guest_name ?? 'Guest'}
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openBooking(booking.id);
          }}
          aria-label={`Open booking: ${booking.guest_name ?? 'guest'}, ${booking.room_code ?? 'no unit'}, ${dayLabel(booking.check_in_date)} to ${dayLabel(booking.check_out_date)}`}
          className="block text-left text-[12px] text-muted focus-visible:underline focus-visible:outline-none"
        >
          <span className="font-medium text-char">{booking.room_code ?? booking.room_name ?? 'No unit'}</span>
          {' · '}
          {dayLabel(booking.check_in_date)} → {dayLabel(booking.check_out_date)}
          {' · '}
          {n} night{n === 1 ? '' : 's'}
          {booking.source === 'WEBSITE' || booking.source === 'BOOKING_COM' ? ` · ${sourceLabel(booking.source)}` : ''}
        </button>
        {note && <div className="text-[12px] text-terra">{note}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2 [&_button]:whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
        <Badge tone={status.tone}>{status.label}</Badge>
        {money && <Badge tone={money.tone}>{money.label}</Badge>}
        {action}
      </div>
      <ChevronRight className="hidden h-4 w-4 shrink-0 text-faint sm:block transition-transform group-hover:translate-x-0.5" />
    </div>
  );
}
