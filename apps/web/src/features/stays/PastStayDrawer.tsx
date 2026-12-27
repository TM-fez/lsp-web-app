import { useRef, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { GuestFormDrawer } from '@/features/guests/GuestFormDrawer';
import { useDeskPanels } from '@/features/desk/panels';
import { GuestPicker, type PickedGuest } from '@/features/reservations/GuestPicker';
import { SOURCES, sourceLabel } from '@/features/reservations/util';
import { useRooms } from '@/features/rooms/hooks';
import { useSubmitKey } from '@/lib/useSubmitKey';
import { todayISO } from '@/lib/utils/date';
import { useAuthStore } from '@/store/auth';
import type { ReservationSource } from '@/types';
import { useRecordPastStay } from './hooks';
import { dayBefore } from './util';

interface Props {
  onClose: () => void;
}

/**
 * (091) "They stayed last week and nobody typed it in." The new-booking form refuses past days,
 * rightly; this is the one place that takes them. It ends on the booking, where the payment goes.
 */
export function PastStayDrawer({ onClose }: Props) {
  const { openBooking } = useDeskPanels();
  const canAddGuest = useAuthStore((s) => s.hasPerm('crm.contacts.create'));
  const { data: rooms } = useRooms();
  const record = useRecordPastStay();
  const key = useSubmitKey();
  const today = todayISO();
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [roomId, setRoomId] = useState('');
  const [guest, setGuest] = useState<PickedGuest | null>(null);
  const [people, setPeople] = useState('1');
  const [source, setSource] = useState<ReservationSource>('WALK_IN');
  const [note, setNote] = useState('');
  const [addingGuest, setAddingGuest] = useState(false);

  const ordered = !checkIn || !checkOut || checkIn < checkOut;
  const past = !checkOut || checkOut <= today;
  const count = /^\d+$/.test(people) ? Number(people) : 0;
  const valid = !!checkIn && !!checkOut && ordered && past && !!roomId && !!guest && count >= 1 && count <= 50;

  const inFlight = useRef(false);
  async function submit() {
    if (!valid || !guest || inFlight.current) return;
    inFlight.current = true;
    try {
      const saved = await record.mutateAsync({
        input: {
          contact_id: guest.id, room_id: roomId, check_in_date: checkIn, check_out_date: checkOut,
          guest_count: count, source, note: note.trim() || undefined,
        },
        key: key.current(),
      });
      onClose();
      openBooking(saved.id);
    } catch {
      /* hook surfaces the error toast; keep the form open */
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record a past stay</DialogTitle>
          <DialogDescription>
            For a guest who has already come and gone. If the booking is in the app, open it instead and choose “They stayed”.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="past-in">Arrived</Label>
              <Input id="past-in" type="date" max={dayBefore(today)} value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="past-out">Left</Label>
              <Input id="past-out" type="date" min={checkIn || undefined} max={today} value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
            </div>
          </div>
          {!ordered && <p className="text-xs text-terra">The day they left must be after the day they arrived.</p>}
          {!past && <p className="text-xs text-terra">This stay isn’t over yet — make a normal booking and check them in.</p>}
          <div className="flex flex-col gap-1">
            <Label htmlFor="past-unit">Unit</Label>
            <Select id="past-unit" value={roomId} onChange={(e) => setRoomId(e.target.value)}>
              <option value="">Select a unit…</option>
              {(rooms ?? []).map((r) => (
                <option key={r.id} value={r.id}>{r.code} · {r.name}</option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label>Guest</Label>
            <GuestPicker value={guest} onChange={setGuest} disabled={record.isPending} />
            {canAddGuest && !guest && (
              <Button variant="ghost" size="sm" className="self-start" onClick={() => setAddingGuest(true)}>
                <UserPlus className="h-4 w-4" /> New guest
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="past-people">How many people?</Label>
              <Input id="past-people" inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="past-source">How did they book?</Label>
              <Select id="past-source" value={source} onChange={(e) => setSource(e.target.value as ReservationSource)}>
                {/* Booking.com stays arrive from Booking.com and are claimed on the calendar. */}
                {SOURCES.filter((s) => s !== 'BOOKING_COM').map((s) => (
                  <option key={s} value={s}>{sourceLabel(s)}</option>
                ))}
              </Select>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="past-note">Note (optional)</Label>
            <Input id="past-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <Button variant="primary" className="self-start" disabled={!valid || record.isPending} onClick={submit}>
            {record.isPending && <Spinner className="h-4 w-4 text-cream" />} Record this stay
          </Button>
          <p className="text-xs text-muted">It is priced at today’s rates. You can record what they paid on the next screen.</p>
        </div>
        <GuestFormDrawer
          open={addingGuest}
          onOpenChange={setAddingGuest}
          onAdded={(g) => setGuest({ id: g.id, name: g.name })}
        />
      </DialogContent>
    </Dialog>
  );
}
