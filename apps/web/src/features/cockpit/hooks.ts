import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getBoard } from '@/lib/api/cockpit';
import { checkIn, checkOut, previewCheckOut, type CheckoutAnswers } from '@/lib/api/frontdesk';
import { transition, type HousekeepingAction } from '@/lib/api/housekeeping';
import { toast } from '@/store/toast';
import type { CockpitBoard } from '@/types';

const BOARD_KEY = ['cockpit-board'] as const;

/** `enabled` is for screens that also serve people without `cockpit.read`. */
export function useCockpitBoard(enabled = true) {
  return useQuery<CockpitBoard>({
    queryKey: BOARD_KEY,
    queryFn: getBoard,
    refetchInterval: 20_000,
    enabled,
  });
}

function errMessage(e: unknown): string {
  const anyErr = e as { response?: { data?: { message?: string; error?: string } } };
  return anyErr?.response?.data?.message || anyErr?.response?.data?.error || 'Something went wrong';
}

export function useCheckIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (reservationId: string) => checkIn(reservationId),
    onSuccess: () => {
      toast.success('Guest checked in');
      qc.invalidateQueries({ queryKey: ['reservations'] });
      qc.invalidateQueries({ queryKey: BOARD_KEY });
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function useCheckOut() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ occupancyId, answers }: { occupancyId: string; answers?: CheckoutAnswers }) =>
      checkOut(occupancyId, answers),
    onSuccess: () => {
      toast.success('Guest checked out — unit queued for cleaning');
      // Extra nights may just have been billed, so anything showing this booking’s money is stale.
      qc.invalidateQueries({ queryKey: ['reservations'] });
      qc.invalidateQueries({ queryKey: ['finance'] });
      qc.invalidateQueries({ queryKey: BOARD_KEY });
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

/** Asked at the moment Check out is pressed, so the figures are never a stale page’s. */
export function useCheckOutPreview() {
  return useMutation({
    mutationFn: (occupancyId: string) => previewCheckOut(occupancyId),
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function useHousekeepingTransition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, action }: { roomId: string; action: HousekeepingAction }) =>
      transition(roomId, action),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: BOARD_KEY });
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function invalidateBoardKey() {
  return BOARD_KEY;
}

export { errMessage };
