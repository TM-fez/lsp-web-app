import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useAuthStore } from '@/store/auth';
import { unitHasBookingsMessage } from '@/lib/api/errors';
import { useRoomStatusAction, type RoomStatusAction } from '@/features/rooms/hooks';
import { RoomFormDrawer } from '@/features/rooms/RoomFormDrawer';
import type { Room, RoomStatus } from '@/types';

interface Props {
  room: Room;
  /** The live state from the card, which refreshes on its own; the record behind it may be older. */
  status: RoomStatus;
  onRemoved: () => void;
}

/** Never wrap, and a comfortable tap target on a phone (R6 #13). */
const ACTION = 'min-h-10 whitespace-nowrap sm:min-h-0';

/**
 * (2026-12) The unit's own record on its card: what kind it is, who owns it, and — for those who
 * manage units — closing it, reopening it and editing it. This was a second list ("Unit details")
 * that people had to find before they could take a unit off sale.
 */
export function UnitRecord({ room, status, onRemoved }: Props) {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const canUpdate = hasPerm('rooms.update');
  const statusAction = useRoomStatusAction();
  // A copy taken when Edit is pressed: a refresh behind the form must not wipe what is being typed.
  const [editing, setEditing] = useState<Room | null>(null);
  // (R7 N7-4) The server's "this unit still has bookings ahead" question, waiting for an answer.
  const [question, setQuestion] = useState<{ action: RoomStatusAction; message: string } | null>(null);

  function changeStatus(action: RoomStatusAction, confirm = false) {
    setQuestion(null);
    statusAction.mutate(confirm ? { id: room.id, action, confirm } : { id: room.id, action }, {
      onError: (e) => {
        const message = unitHasBookingsMessage(e);
        if (message) setQuestion({ action, message });
      },
    });
  }

  const owner = room.ownership === 'LANDLORD' ? `Landlord${room.landlord_name ? ` — ${room.landlord_name}` : ''}` : 'Lifestyle';
  const busy = statusAction.isPending;

  return (
    <section className="flex flex-col gap-3 border-t border-line pt-4">
      <h3 className="text-[11px] uppercase tracking-[0.2em] text-muted">About this unit</h3>
      <dl className="grid grid-cols-[6rem_1fr] gap-y-1 text-sm">
        <dt className="text-muted">Type</dt>
        <dd className="capitalize text-ink">{room.type.toLowerCase()}</dd>
        <dt className="text-muted">Sleeps</dt>
        <dd className="text-ink">{room.capacity}</dd>
        <dt className="text-muted">Owner</dt>
        <dd className="text-ink">{owner}</dd>
        {room.notes && (
          <>
            <dt className="text-muted">Notes</dt>
            <dd className="whitespace-pre-line text-ink">{room.notes}</dd>
          </>
        )}
      </dl>

      {canUpdate && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" className={ACTION} onClick={() => setEditing(room)}>
            <Pencil className="h-4 w-4" /> Edit details
          </Button>
          {status === 'AVAILABLE' && (
            <>
              <Button size="sm" variant="outline" className={ACTION} disabled={busy} onClick={() => changeStatus('maintenance')}>
                Close for repairs
              </Button>
              <Button size="sm" variant="outline" className={ACTION} disabled={busy} onClick={() => changeStatus('out-of-service')}>
                Take out of service
              </Button>
            </>
          )}
          {(status === 'MAINTENANCE' || status === 'OUT_OF_SERVICE') && (
            <Button size="sm" variant="outline" className={ACTION} disabled={busy} onClick={() => changeStatus('restore')}>
              Reopen unit
            </Button>
          )}
          {busy && <Spinner />}
        </div>
      )}
      {canUpdate && status === 'OCCUPIED' && (
        <p className="text-xs text-muted">This unit can be closed once the guest has checked out.</p>
      )}

      {/* (R8 #1) Asked right under the buttons, and it names the unit. */}
      {question && (
        <div role="alert" className="flex flex-col gap-3 rounded-md border border-terra/40 bg-paper px-4 py-3 text-sm text-char">
          <p>
            <span className="font-medium text-ink">{room.code}:</span> {question.message}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className={ACTION} onClick={() => setQuestion(null)}>
              Keep it open
            </Button>
            <Button size="sm" variant="primary" className={ACTION} onClick={() => changeStatus(question.action, true)}>
              {question.action === 'maintenance' ? 'Close it for repairs anyway' : 'Take it out of service anyway'}
            </Button>
          </div>
        </div>
      )}

      <RoomFormDrawer
        open={!!editing}
        onOpenChange={(o) => !o && setEditing(null)}
        room={editing}
        canDelete={hasPerm('rooms.delete')}
        onRemoved={onRemoved}
      />
    </section>
  );
}
