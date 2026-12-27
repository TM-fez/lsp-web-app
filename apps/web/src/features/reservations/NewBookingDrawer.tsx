import { useContext, useEffect, useRef, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { DeskPanelsContext } from '@/features/desk/panels';
import { GuestFormDrawer } from '@/features/guests/GuestFormDrawer';
import { useAuthStore } from '@/store/auth';
import { cn } from '@/lib/utils/cn';
import { todayISO } from '@/lib/utils/date';
import { formatMoney } from '@/lib/utils/money';
import type { FreeUnit } from '@/lib/api/reservations';
import type { ReservationSource } from '@/types';
import { GuestPicker, type PickedGuest } from './GuestPicker';
import { useCreateReservation, useFreeUnits } from './hooks';
import { SOURCES, fmtDate, sourceLabel } from './util';

export interface NewBookingInitial {
  room_id?: string;
  check_in_date?: string;
  check_out_date?: string;
  /** (Desk) A booking started from a guest's card already knows who it is for. */
  guest?: { id: string; name: string };
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: NewBookingInitial | null;
}

function nextDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * (Review 2026-12) A new booking in the order the phone call goes: which nights, which unit and
 * for how much, who for. The old form asked for the guest first and showed no price at all, so a
 * caller asking "what's free this weekend, and how much?" could not be answered from it. Only
 * units that can really be booked are listed; the server still has the last word on saving.
 */
export function NewBookingDrawer({ open, onOpenChange, initial }: Props) {
  const desk = useContext(DeskPanelsContext);
  const canAddGuest = useAuthStore((s) => s.hasPerm('crm.contacts.create'));
  const create = useCreateReservation();

  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [roomId, setRoomId] = useState('');
  const [guest, setGuest] = useState<PickedGuest | null>(null);
  const [source, setSource] = useState<ReservationSource>('WALK_IN');
  const [coordinator, setCoordinator] = useState<PickedGuest | null>(null);
  const [billingContact, setBillingContact] = useState<PickedGuest | null>(null);
  const [notes, setNotes] = useState('');
  const [addingGuest, setAddingGuest] = useState(false);

  useEffect(() => {
    if (!open) return;
    const from = initial?.check_in_date ?? todayISO();
    setCheckIn(from);
    setCheckOut(initial?.check_out_date ?? nextDay(from));
    setRoomId(initial?.room_id ?? '');
    setGuest(initial?.guest ?? null);
    setSource('WALK_IN');
    setCoordinator(null);
    setBillingContact(null);
    setNotes('');
    setAddingGuest(false);
  }, [open, initial]);

  const datesOk = !!checkIn && !!checkOut && checkIn < checkOut && checkIn >= todayISO();
  const free = useFreeUnits({ check_in_date: checkIn, check_out_date: checkOut }, open && datesOk);
  // Someone arriving today needs a unit they can walk into: the clean ones come first.
  const units = datesOk
    ? [...(free.data?.units ?? [])].sort((a, b) =>
        checkIn === todayISO() ? Number(a.housekeeping_status !== 'READY') - Number(b.housekeeping_status !== 'READY') : 0,
      )
    : [];
  const unit = units.find((u) => u.id === roomId) ?? null;
  const askedFor = !!roomId && !!free.data && datesOk && !unit;
  const nights = free.data?.nights ?? 0;
  const valid = datesOk && !!unit && !!guest;

  // A ref, not `isPending`: a double click lands before the button re-renders disabled.
  const submitting = useRef(false);
  async function submit() {
    if (!valid || !guest || !unit || submitting.current) return;
    submitting.current = true;
    try {
      const saved = await create.mutateAsync({
        contact_id: guest.id,
        room_id: unit.id,
        check_in_date: checkIn,
        check_out_date: checkOut,
        notes: notes.trim() || null,
        source,
        booking_coordinator_id: coordinator?.id ?? null,
        billing_contact_id: billingContact?.id ?? null,
      });
      onOpenChange(false);
      // Straight on to the booking itself, where the next step — take a payment, confirm — is.
      if (saved?.id) desk?.openBooking(saved.id);
    } catch {
      /* hook surfaces the error toast; keep the form open */
    } finally {
      submitting.current = false;
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New booking</DialogTitle>
          <DialogDescription>Pick the nights, then a unit, then the guest.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-6">
          <Step no="1" title="Which nights?">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="new-in">Arriving</Label>
                <Input
                  id="new-in"
                  type="date"
                  min={todayISO()}
                  value={checkIn}
                  onChange={(e) => {
                    const from = e.target.value;
                    setCheckIn(from);
                    if (from && (!checkOut || checkOut <= from)) setCheckOut(nextDay(from));
                  }}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="new-out">Leaving</Label>
                <Input
                  id="new-out"
                  type="date"
                  min={checkIn ? nextDay(checkIn) : todayISO(1)}
                  value={checkOut}
                  onChange={(e) => setCheckOut(e.target.value)}
                />
              </div>
            </div>
            {!!checkIn && checkIn < todayISO() && (
              <p className="text-xs text-terra">A new booking can’t start in the past.</p>
            )}
            {!!checkIn && !!checkOut && checkOut <= checkIn && (
              <p className="text-xs text-terra">The leaving day must be after the arriving day.</p>
            )}
          </Step>

          <Step no="2" title="Which unit?">
            {!datesOk ? (
              <p className="text-sm text-muted">Choose the nights first, and the free units show here with their price.</p>
            ) : free.isError ? (
              <p className="text-sm text-terra">
                Couldn’t check which units are free.{' '}
                <button type="button" className="underline" onClick={() => free.refetch()}>
                  Try again
                </button>
              </p>
            ) : !free.data ? (
              <Spinner className="h-5 w-5" />
            ) : units.length === 0 ? (
              <p className="text-sm text-muted">Every unit is taken for at least one of these nights. Try other dates.</p>
            ) : (
              <>
                {askedFor && (
                  <p className="text-xs text-terra">The unit you picked isn’t free for these nights — choose another.</p>
                )}
                <div role="radiogroup" aria-label="Free units" className="flex max-h-72 flex-col overflow-y-auto rounded-md border border-line">
                  {units.map((u) => (
                    <UnitChoice
                      key={u.id}
                      unit={u}
                      currency={free.data.currency}
                      chosen={u.id === roomId}
                      onChoose={() => setRoomId(u.id)}
                    />
                  ))}
                </div>
                <p className="text-xs text-muted">
                  {units.length} free · price for {nights} night{nights === 1 ? '' : 's'}, VAT included
                </p>
              </>
            )}
          </Step>

          <Step no="3" title="Who for?">
            <GuestPicker value={guest} onChange={setGuest} disabled={create.isPending} />
            {!guest && canAddGuest && (
              <Button size="sm" variant="outline" className="self-start" onClick={() => setAddingGuest(true)}>
                <UserPlus className="h-4 w-4" /> New guest
              </Button>
            )}
            <div className="flex flex-col gap-1">
              <Label htmlFor="new-source">How did they book?</Label>
              <Select id="new-source" value={source} onChange={(e) => setSource(e.target.value as ReservationSource)}>
                {SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {sourceLabel(s)}
                  </option>
                ))}
              </Select>
            </div>
          </Step>

          <details className="text-sm">
            <summary className="cursor-pointer text-muted">Company booking, or a note to add?</summary>
            <div className="mt-3 flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <Label>Who arranged it</Label>
                <GuestPicker value={coordinator} onChange={setCoordinator} disabled={create.isPending} />
              </div>
              <div className="flex flex-col gap-1">
                <Label>Who the invoice goes to, if not the guest</Label>
                <GuestPicker value={billingContact} onChange={setBillingContact} disabled={create.isPending} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="new-notes">Notes</Label>
                <textarea
                  id="new-notes"
                  rows={2}
                  placeholder="Special requests, company reference…"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="flex w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                />
              </div>
            </div>
          </details>

          <div className="flex flex-col gap-3 border-t border-line pt-4">
            {unit && (
              <p className="text-sm text-ink">
                <strong>{unit.code}</strong> · {fmtDate(checkIn)} → {fmtDate(checkOut)}
                {unit.total_amount !== null && (
                  <> · <strong>{formatMoney(unit.total_amount, free.data?.currency)}</strong></>
                )}
              </p>
            )}
            <p className="text-xs text-muted">
              Saving holds the unit straight away. You can take the money now or later — that’s the next screen.
            </p>
            <Button variant="primary" onClick={submit} disabled={!valid || create.isPending}>
              {create.isPending && <Spinner className="text-white" />} Book it
            </Button>
          </div>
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

function Step({ no, title, children }: { no: string; title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="flex items-baseline gap-2 font-display text-lg text-ink">
        <span className="text-sm italic text-terra">{no}</span> {title}
      </h3>
      {children}
    </section>
  );
}

function UnitChoice({
  unit, currency, chosen, onChoose,
}: { unit: FreeUnit; currency: string; chosen: boolean; onChoose: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      onClick={onChoose}
      className={cn(
        'flex items-center justify-between gap-3 border-b border-line px-3 py-2.5 text-left text-sm last:border-0',
        chosen ? 'bg-forest text-cream' : 'bg-paper text-ink hover:bg-cream-2',
      )}
    >
      <span className="min-w-0">
        <span className="font-display text-base">{unit.code}</span>
        <span className={cn('block truncate text-xs', chosen ? 'text-oncream' : 'text-muted')}>
          {unit.type.toLowerCase()} · sleeps {unit.capacity}
          {unit.housekeeping_status !== 'READY' && ' · not cleaned yet'}
        </span>
      </span>
      <span className="shrink-0 text-right">
        {unit.total_amount === null ? <span className="text-xs">no price set</span> : formatMoney(unit.total_amount, currency)}
      </span>
    </button>
  );
}
