import { createContext, useContext } from 'react';
import type { BookingSection } from '@/features/reservations/BookingDrawer';

/** Where a new booking starts from: a unit, a guest, or nothing at all. */
export interface NewBookingStart {
  room_id?: string;
  check_in_date?: string;
  check_out_date?: string;
  guest?: { id: string; name: string };
}

/**
 * (Desk) The thread staff follow through their day: a guest → their booking → its unit → the
 * next guest in it. Any Desk screen can open any of these in place, and opening one replaces the
 * one before — so a person never has to leave the page, remember a name and search for it again.
 * That "go to another screen and look it up" step is what made the classic portal feel forced.
 */
export interface DeskPanels {
  /** `section` opens the booking on one job — check-out's "take payment" lands on the payment form. */
  openBooking: (id: string, section?: BookingSection) => void;
  openGuest: (id: string) => void;
  openUnit: (roomId: string) => void;
  newBooking: (start?: NewBookingStart) => void;
}

export const DeskPanelsContext = createContext<DeskPanels | null>(null);

export function useDeskPanels(): DeskPanels {
  const ctx = useContext(DeskPanelsContext);
  if (!ctx) throw new Error('useDeskPanels must be used inside <DeskPanelsProvider>');
  return ctx;
}
