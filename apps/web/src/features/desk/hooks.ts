import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { listReservations, type ReservationListParams } from '@/lib/api/reservations';

/**
 * (Desk) How often a Desk screen re-reads the server on its own. The front desk works in real
 * time — a guest checked in at the tablet, a booking from the website, a unit marked clean —
 * and two people at the same counter must see the same house without pressing refresh.
 * 20 s matches the cockpit board, which the Today screen reads.
 */
export const DESK_LIVE_MS = 20_000;

/**
 * Bookings for a Desk list, refreshed live. The key sits under ['reservations'] on purpose:
 * every booking/payment mutation already invalidates that prefix, so a change made in an open
 * booking shows in the list behind it the moment the drawer closes.
 */
export function useLiveBookings(params: ReservationListParams, enabled = true) {
  return useQuery({
    queryKey: ['reservations', 'desk', params],
    queryFn: () => listReservations(params),
    refetchInterval: DESK_LIVE_MS,
    placeholderData: keepPreviousData,
    enabled,
  });
}
