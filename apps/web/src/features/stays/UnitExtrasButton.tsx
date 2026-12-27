import { useState } from 'react';
import { Banknote, Plus } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useAuthStore } from '@/store/auth';
import { cn } from '@/lib/utils/cn';
import { dayLabel } from '@/features/desk/util';
import { AddChargeForm, TakeCashForm } from './BillForms';
import { useStayInUnit } from './hooks';

interface Props {
  roomId: string;
  roomCode: string;
  className?: string;
}

/**
 * (091) For whoever is standing in the unit — usually a cleaner: "they gave me cash", "they broke
 * the lamp". It finds the stay from the unit, so nobody has to look up a booking they can't open,
 * and it never shows what the guest owes.
 */
export function UnitExtrasButton({ roomId, roomCode, className }: Props) {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const canCharge = hasPerm('stay_charges.create');
  const canCash = hasPerm('cash.take');
  const [open, setOpen] = useState(false);
  if (!canCharge && !canCash) return null;
  return (
    <>
      <Button variant="outline" className={className} onClick={() => setOpen(true)}>
        <Banknote className="h-4 w-4" /> Cash or extras
      </Button>
      {open && <UnitExtras roomId={roomId} roomCode={roomCode} canCharge={canCharge} canCash={canCash} onClose={() => setOpen(false)} />}
    </>
  );
}

interface ExtrasProps {
  roomId: string;
  roomCode: string;
  canCharge: boolean;
  canCash: boolean;
  onClose: () => void;
}

function UnitExtras({ roomId, roomCode, canCharge, canCash, onClose }: ExtrasProps) {
  const stay = useStayInUnit(roomId);
  const [job, setJob] = useState<'cash' | 'charge' | null>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cash or extras — {roomCode}</DialogTitle>
          <DialogDescription>
            {stay.data
              ? `${stay.data.guest_name} · ${stay.data.in_house ? 'leaves' : 'left'} ${dayLabel(stay.data.check_out_date)}`
              : stay.isLoading
                ? 'Finding who this is for…'
                : 'For the guest who is here, or has just left.'}
          </DialogDescription>
        </DialogHeader>
        {stay.isLoading ? (
          <Spinner className="h-6 w-6" />
        ) : stay.isError ? (
          <div className="text-sm text-muted">
            Couldn’t find out who is in this unit.{' '}
            <button type="button" className="underline" onClick={() => stay.refetch()}>Try again</button>
          </div>
        ) : !stay.data ? (
          <p className="text-sm text-muted">
            Nobody is in {roomCode}, and nobody left it in the last week. If this is about an older stay, ask reception to add it to that booking.
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3">
              {canCash && (
                <Choice active={job === 'cash'} onClick={() => setJob('cash')} icon={<Banknote className="h-5 w-5" />}>
                  Guest gave me cash
                </Choice>
              )}
              {canCharge && (
                <Choice active={job === 'charge'} onClick={() => setJob('charge')} icon={<Plus className="h-5 w-5" />}>
                  Add an extra charge
                </Choice>
              )}
            </div>
            {job === 'cash' && <TakeCashForm reservationId={stay.data.reservation_id} onDone={onClose} />}
            {job === 'charge' && <AddChargeForm reservationId={stay.data.reservation_id} onDone={onClose} />}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Choice({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'flex min-h-20 flex-col items-center justify-center gap-2 rounded-md border p-3 text-sm',
        active ? 'border-ink bg-ink text-cream' : 'border-line-2 bg-paper text-ink hover:border-ink',
      )}
    >
      {icon}
      {children}
    </button>
  );
}
