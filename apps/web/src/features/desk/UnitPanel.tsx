import { useState } from 'react';
import { CalendarPlus, Wrench } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { useAuthStore } from '@/store/auth';
import { useRooms } from '@/features/rooms/hooks';
import { useCockpitBoard, useHousekeepingTransition } from '@/features/cockpit/hooks';
import { housekeepingTone, isAssignable, roomStatusTone, taskActionLabel } from '@/features/cockpit/status';
import { MaintenanceFormDrawer } from '@/features/maintenance/MaintenanceFormDrawer';
import type { HousekeepingAction } from '@/lib/api/housekeeping';
import type { HousekeepingTaskStatus, Reservation } from '@/types';
import { UnitExtrasButton } from '@/features/stays/UnitExtrasButton';
import { useLiveBookings } from './hooks';
import { useDeskPanels } from './panels';
import { BookingRow } from './BookingRow';
import { dayLabel } from './util';

interface Props {
  roomId: string;
  onClose: () => void;
}

const NEXT_CLEAN_STEP: Record<Exclude<HousekeepingTaskStatus, 'DONE'>, HousekeepingAction> = {
  OPEN: 'start',
  CLEANING: 'inspect',
  INSPECTED: 'ready',
};
const AHEAD = new Set<Reservation['status']>(['PENDING', 'CONFIRMED', 'CHECKED_IN']);

/** Plain words for a unit's state — what staff would say out loud. */
function unitStateLabel(status: string): string {
  switch (status) {
    case 'AVAILABLE': return 'free';
    case 'OCCUPIED': return 'guest staying';
    case 'MAINTENANCE': return 'under repair';
    case 'OUT_OF_SERVICE': return 'out of service';
    default: return status.toLowerCase();
  }
}

/**
 * (Desk) A unit's card: who is in it, whether it is clean, who is coming next, and the one
 * cleaning step it is waiting for. Everything a person standing at the door of B4 needs, on one
 * card, and every name on it opens that guest or booking in place.
 */
export function UnitPanel({ roomId, onClose }: Props) {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const { openBooking, newBooking } = useDeskPanels();
  const board = useCockpitBoard();
  const { data: rooms } = useRooms();
  const clean = useHousekeepingTransition();
  const bookings = useLiveBookings({ room_id: roomId }, hasPerm('reservations.read'));
  const [reporting, setReporting] = useState(false);

  const unit = board.data?.units.find((u) => u.room_id === roomId);
  const task = board.data?.housekeeping_queue.find((q) => q.room_id === roomId);
  const step = task && task.task_status !== 'DONE' ? NEXT_CLEAN_STEP[task.task_status] : null;
  const stepLabel = task ? taskActionLabel[task.task_status] : null;
  const ahead = (bookings.data?.data ?? [])
    .filter((r) => AHEAD.has(r.status) && r.id !== unit?.reservation_id)
    .sort((a, b) => a.check_in_date.localeCompare(b.check_in_date))
    .slice(0, 5);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="bg-cream">
        {!unit ? (
          <div className="flex flex-1 items-center justify-center">
            {/* Radix needs a title even while loading, for screen readers. */}
            <DialogTitle>
              <span className="sr-only">Opening this unit…</span>
            </DialogTitle>
            {board.isError ? (
              <p className="text-sm text-terra">Couldn’t load this unit. Close this and try again.</p>
            ) : (
              <Spinner className="h-6 w-6" />
            )}
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                <span className="font-display text-3xl font-normal text-ink">{unit.code}</span>
              </DialogTitle>
              <DialogDescription>
                {[unit.name, unit.building_name, unit.property_name].filter(Boolean).join(' · ')}
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-wrap gap-2">
              <Badge tone={roomStatusTone[unit.status]}>{unitStateLabel(unit.status)}</Badge>
              <Badge tone={housekeepingTone[unit.housekeeping_status]}>
                {unit.housekeeping_status === 'READY' ? 'clean and ready' : unit.housekeeping_status.toLowerCase()}
              </Badge>
            </div>

            {/* Who is in it now. */}
            {unit.reservation_id && (
              <button
                type="button"
                onClick={() => openBooking(unit.reservation_id!)}
                className="rounded-md border border-line bg-paper p-4 text-left hover:border-ink"
              >
                <div className="text-[11px] uppercase tracking-[0.2em] text-muted">Staying now</div>
                <div className="font-display text-xl text-ink">{unit.guest_name ?? 'Guest'}</div>
                {unit.check_out_date && (
                  <div className="text-sm text-muted">Leaves {dayLabel(unit.check_out_date)}</div>
                )}
              </button>
            )}

            {/* The one cleaning step this unit is waiting for. */}
            {step && stepLabel && hasPerm('housekeeping.update') && (
              <div className="flex items-center justify-between gap-3 rounded-md border border-line bg-paper p-4">
                <div className="text-sm text-ink">This unit is waiting for housekeeping.</div>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={clean.isPending}
                  onClick={() => clean.mutate({ roomId, action: step })}
                >
                  {stepLabel}
                </Button>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {hasPerm('reservations.create') && isAssignable(unit.status, unit.housekeeping_status) && (
                <Button variant="primary" onClick={() => newBooking({ room_id: unit.room_id })}>
                  <CalendarPlus className="h-4 w-4" /> Book this unit
                </Button>
              )}
              <UnitExtrasButton roomId={unit.room_id} roomCode={unit.code} />
              {hasPerm('maintenance.create') && (
                <Button variant="outline" onClick={() => setReporting(true)}>
                  <Wrench className="h-4 w-4" /> Report a problem
                </Button>
              )}
            </div>

            {hasPerm('reservations.read') && (
              <section>
                <h3 className="mb-1 text-[11px] uppercase tracking-[0.2em] text-muted">Coming up in {unit.code}</h3>
                {bookings.isLoading && <Spinner className="h-5 w-5" />}
                {!bookings.isLoading && ahead.length === 0 && (
                  <p className="text-sm text-muted">Nobody else is booked into this unit yet.</p>
                )}
                {ahead.map((r) => (
                  <BookingRow key={r.id} booking={r} />
                ))}
              </section>
            )}
          </>
        )}
        <MaintenanceFormDrawer
          open={reporting}
          onOpenChange={setReporting}
          rooms={rooms ?? []}
          canUpdate={hasPerm('maintenance.update')}
        />
      </DialogContent>
    </Dialog>
  );
}
