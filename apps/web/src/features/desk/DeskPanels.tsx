import { useMemo, useState, type ReactNode } from 'react';
import { useAuthStore } from '@/store/auth';
import { useRooms } from '@/features/rooms/hooks';
import { useReservation } from '@/features/reservations/hooks';
import { ReservationFormDrawer } from '@/features/reservations/ReservationFormDrawer';
import type { BookingSection } from '@/features/reservations/BookingDrawer';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { DeskPanelsContext, type DeskPanels, type NewBookingStart } from './panels';
import { GuestPanel } from './GuestPanel';
import { UnitPanel } from './UnitPanel';

type Opened =
  | { kind: 'booking'; id: string; section?: BookingSection }
  | { kind: 'guest'; id: string }
  | { kind: 'unit'; id: string }
  | { kind: 'new'; start: NewBookingStart | null }
  | null;

interface Props {
  children: ReactNode;
}

/**
 * Holds the one panel that is open on a Desk screen. One at a time, deliberately: following a
 * link from a guest to their booking swaps the panel rather than stacking a second drawer over
 * the first, which is how people lose their place.
 *
 * The booking panel IS the classic booking drawer — payments, refunds, discounts, confirming
 * without payment and every money rule behind them are reused as they are, not rebuilt.
 */
export function DeskPanelsProvider({ children }: Props) {
  const [opened, setOpened] = useState<Opened>(null);

  const api = useMemo<DeskPanels>(
    () => ({
      openBooking: (id, section) => setOpened({ kind: 'booking', id, section }),
      openGuest: (id) => setOpened({ kind: 'guest', id }),
      openUnit: (id) => setOpened({ kind: 'unit', id }),
      newBooking: (start) => setOpened({ kind: 'new', start: start ?? null }),
    }),
    [],
  );
  const close = () => setOpened(null);

  return (
    <DeskPanelsContext.Provider value={api}>
      {children}
      {opened?.kind === 'booking' && <BookingById key={opened.id} id={opened.id} section={opened.section} onClose={close} />}
      {opened?.kind === 'guest' && <GuestPanel id={opened.id} onClose={close} />}
      {opened?.kind === 'unit' && <UnitPanel roomId={opened.id} onClose={close} />}
      {opened?.kind === 'new' && <NewBooking start={opened.start} onClose={close} />}
    </DeskPanelsContext.Provider>
  );
}

/** Loads one booking and opens the full booking drawer on it. */
function BookingById({ id, section, onClose }: { id: string; section?: BookingSection; onClose: () => void }) {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const booking = useReservation(id);
  const { data: rooms } = useRooms();
  if (!booking.data) {
    // A link from an old notification can point at a booking that has since been removed: say so,
    // rather than a tap that does nothing.
    if (!booking.isError) return null;
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent>
          <DialogTitle>This booking didn’t open</DialogTitle>
          <DialogDescription>It may have been removed, or the connection dropped. Try again, or search for it in Bookings.</DialogDescription>
          <Button variant="outline" onClick={() => booking.refetch()}>Try again</Button>
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <ReservationFormDrawer
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      reservation={booking.data}
      section={section}
      rooms={rooms ?? []}
      canUpdate={hasPerm('reservations.update')}
      canCancel={hasPerm('reservations.delete')}
    />
  );
}

function NewBooking({ start, onClose }: { start: NewBookingStart | null; onClose: () => void }) {
  const { data: rooms } = useRooms();
  // A stable object: the drawer resets its form whenever `initial` changes identity.
  const initial = useMemo(() => start, [start]);
  return (
    <ReservationFormDrawer
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      rooms={rooms ?? []}
      initial={initial}
    />
  );
}
