import type { Reservation, Room } from '@/types';
import { BookingDrawer, type BookingSection } from './BookingDrawer';
import { NewBookingDrawer, type NewBookingInitial } from './NewBookingDrawer';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reservation?: Reservation | null;
  rooms: Room[];
  canUpdate?: boolean;
  canCancel?: boolean;
  /** (Calendar, Desk) What a new booking already knows. Ignored for an existing one. */
  initial?: NewBookingInitial | null;
  section?: BookingSection;
}

/** One door to a booking: the short form for a new one, the summary for one that exists. */
export function ReservationFormDrawer({ reservation, initial, ...rest }: Props) {
  if (!reservation) return <NewBookingDrawer open={rest.open} onOpenChange={rest.onOpenChange} initial={initial} />;
  return <BookingDrawer {...rest} reservation={reservation} />;
}
