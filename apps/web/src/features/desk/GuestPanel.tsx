import { useState } from 'react';
import { CalendarPlus, Mail, Pencil } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { CallButton } from '@/components/CallButton';
import { WhatsAppButton } from '@/components/WhatsAppButton';
import { useAuthStore } from '@/store/auth';
import { useGuest } from '@/features/guests/hooks';
import { GuestFormDrawer } from '@/features/guests/GuestFormDrawer';
import type { Reservation } from '@/types';
import { useLiveBookings } from './hooks';
import { useDeskPanels } from './panels';
import { BookingRow } from './BookingRow';

interface Props {
  id: string;
  onClose: () => void;
}

const LIVE = new Set<Reservation['status']>(['PENDING', 'CONFIRMED', 'CHECKED_IN']);

/**
 * (Desk) A guest's card: how to reach them, and every stay they have with us — the ones still
 * ahead first. "Book again" starts a booking with the guest already chosen, so a returning
 * guest on the phone is one tap from a new stay instead of a search on another screen.
 */
export function GuestPanel({ id, onClose }: Props) {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const { newBooking } = useDeskPanels();
  const guest = useGuest(id);
  const stays = useLiveBookings({ contact_id: id }, hasPerm('reservations.read'));
  const [editing, setEditing] = useState(false);

  const all = stays.data?.data ?? [];
  const ahead = all.filter((r) => LIVE.has(r.status)).sort((a, b) => a.check_in_date.localeCompare(b.check_in_date));
  const past = all.filter((r) => !LIVE.has(r.status)).sort((a, b) => b.check_in_date.localeCompare(a.check_in_date));
  const g = guest.data;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="bg-cream">
        {!g ? (
          <div className="flex flex-1 items-center justify-center">
            {/* Radix needs a title even while loading, for screen readers. */}
            <DialogTitle>
              <span className="sr-only">Opening this guest…</span>
            </DialogTitle>
            {guest.isError ? (
              <p className="text-sm text-terra">Couldn’t load this guest. Close this and try again.</p>
            ) : (
              <Spinner className="h-6 w-6" />
            )}
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                <span className="font-display text-3xl font-normal text-ink">{g.name}</span>
              </DialogTitle>
              <DialogDescription>
                {[g.company, g.previous_stays ? `${g.previous_stays} stays before this system` : null]
                  .filter(Boolean)
                  .join(' · ') || 'Guest'}
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-wrap items-center gap-2">
              <CallButton phone={g.phone} />
              <WhatsAppButton phone={g.phone} message={`Hello ${g.name.split(' ')[0]}, `} />
              {g.email && (
                <a
                  href={`mailto:${g.email}`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-2 bg-paper px-3 text-sm text-ink hover:bg-cream-2"
                >
                  <Mail className="h-4 w-4" /> Email
                </a>
              )}
              {hasPerm('crm.contacts.update') && (
                <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                  <Pencil className="h-4 w-4" /> Edit details
                </Button>
              )}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted">Phone</dt>
              <dd className="text-ink">{g.phone ?? '—'}</dd>
              <dt className="text-muted">Email</dt>
              <dd className="break-all text-ink">{g.email ?? '—'}</dd>
              {g.notes && (
                <>
                  <dt className="text-muted">Notes</dt>
                  <dd className="whitespace-pre-wrap text-ink">{g.notes}</dd>
                </>
              )}
            </dl>

            {hasPerm('reservations.create') && (
              <Button variant="primary" onClick={() => newBooking({ guest: { id: g.id, name: g.name } })}>
                <CalendarPlus className="h-4 w-4" /> Book a stay for {g.name.split(' ')[0]}
              </Button>
            )}

            {hasPerm('reservations.read') && (
              <section className="flex flex-col gap-4">
                {stays.isLoading && <Spinner className="h-5 w-5" />}
                {!stays.isLoading && all.length === 0 && (
                  <p className="text-sm text-muted">
                    No stays with us yet. When this guest books, their stays will show here.
                  </p>
                )}
                {ahead.length > 0 && (
                  <div>
                    <h3 className="mb-1 text-[11px] uppercase tracking-[0.2em] text-muted">Current and upcoming</h3>
                    {ahead.map((r) => (
                      <BookingRow key={r.id} booking={r} hideGuest />
                    ))}
                  </div>
                )}
                {past.length > 0 && (
                  <div>
                    <h3 className="mb-1 text-[11px] uppercase tracking-[0.2em] text-muted">Past</h3>
                    {past.map((r) => (
                      <BookingRow key={r.id} booking={r} hideGuest />
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}
        {g && <GuestFormDrawer open={editing} onOpenChange={setEditing} guest={g} canDelete={hasPerm('crm.contacts.delete')} />}
      </DialogContent>
    </Dialog>
  );
}
