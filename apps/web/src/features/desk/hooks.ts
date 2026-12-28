import { useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { listReservations, type ReservationListParams } from '@/lib/api/reservations';
import { useAuthStore } from '@/store/auth';
import { useCockpitBoard } from '@/features/cockpit/hooks';
import { useRooms } from '@/features/rooms/hooks';
import type { CockpitUnit, Room } from '@/types';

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

/** A unit as the Units list and card show it: its live state, plus its record when loaded. */
export interface UnitRow extends CockpitUnit {
  room?: Room;
}

/** The same unit for someone who may read units but not the live board: no guest, no leaving day. */
function fromRoom(r: Room): UnitRow {
  return {
    room_id: r.id,
    name: r.name,
    code: r.code,
    type: r.type,
    status: r.status,
    housekeeping_status: r.housekeeping_status,
    capacity: r.capacity,
    floor: r.floor,
    building_id: r.building_id,
    building_name: r.building_name,
    property_id: r.property_id,
    property_name: r.property_name,
    guest_name: null,
    occupancy_id: null,
    reservation_id: null,
    check_out_date: null,
    room: r,
  };
}

/**
 * (2026-12) The one list of units. There used to be two — the live tiles (`cockpit.read`) and
 * "Unit details" (`rooms.read`) — and a unit could only be closed from the second. Each person
 * still gets only what their permissions already served them: maintenance and accounts read units
 * without the board, so their list simply has no guest names.
 */
export function useUnits() {
  const canSeeBoard = useAuthStore((s) => s.hasPerm)('cockpit.read');
  const board = useCockpitBoard(canSeeBoard);
  const rooms = useRooms(canSeeBoard ? {} : { refetchInterval: DESK_LIVE_MS });

  const units = useMemo<UnitRow[]>(() => {
    if (!canSeeBoard) return (rooms.data ?? []).map(fromRoom);
    const byId = new Map((rooms.data ?? []).map((r) => [r.id, r]));
    return (board.data?.units ?? []).map((u) => ({ ...u, room: byId.get(u.room_id) }));
  }, [canSeeBoard, board.data, rooms.data]);

  const main = canSeeBoard ? board : rooms;
  return { units, isLoading: main.isLoading, isError: main.isError, refetch: main.refetch };
}
