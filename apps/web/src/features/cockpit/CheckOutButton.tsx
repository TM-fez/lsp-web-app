import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { formatMoney } from '@/lib/utils/money';
import type { CheckoutPreview } from '@/lib/api/frontdesk';
import { fmtDate } from '@/features/reservations/util';
import { useCheckOut, useCheckOutPreview } from './hooks';

interface Props {
  occupancyId: string;
  guestName: string;
  /** Opens the booking to take a payment. Left out where the booking can't be opened in place. */
  onTakePayment?: () => void;
}

/**
 * (Review 2026-12) Check out, with the questions a receptionist asks before handing back the key:
 * did they stay longer than booked, and do they still owe anything? A guest who is square leaves
 * with one tap, as before. The server asks the same questions (409 "Checkout Question"), so this
 * box can't be skipped by an old tab.
 */
export function CheckOutButton({ occupancyId, guestName, onTakePayment }: Props) {
  const preview = useCheckOutPreview();
  const checkOut = useCheckOut();
  const [facts, setFacts] = useState<CheckoutPreview | null>(null);
  const [charge, setCharge] = useState(true);

  const busy = preview.isPending || checkOut.isPending;

  async function start() {
    if (busy) return;
    try {
      const p = await preview.mutateAsync(occupancyId);
      if (p.nights_over === 0 && p.nights_unused === 0 && p.outstanding === 0) {
        await checkOut.mutateAsync({ occupancyId });
        return;
      }
      setCharge(p.extra_problem === null);
      setFacts(p);
    } catch {
      /* hook surfaces the error toast */
    }
  }

  const over = facts?.nights_over ?? 0;
  const owes = !facts ? 0 : over > 0 && charge ? (facts.outstanding_with_extra ?? facts.outstanding) : facts.outstanding;

  async function confirm() {
    try {
      await checkOut.mutateAsync({
        occupancyId,
        answers: {
          ...(over > 0 ? { extra_nights: charge ? 'CHARGE' : 'WAIVE' } : {}),
          ...(owes > 0 ? { confirm_unpaid: true } : {}),
        },
      });
      setFacts(null);
    } catch {
      /* hook surfaces the error toast; the box stays open */
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" disabled={busy} onClick={start}>
        Check out
      </Button>
      <Dialog open={facts !== null} onOpenChange={(o) => !o && setFacts(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Check out {guestName}?</DialogTitle>
            <DialogDescription>A few things to settle before they go.</DialogDescription>
          </DialogHeader>
          {facts && (
            <div className="flex flex-col gap-4 text-sm text-ink">
              {over > 0 && (
                <fieldset className="flex flex-col gap-2 rounded-md border border-line p-3">
                  <legend className="px-1 font-medium">
                    Stayed {nightsText(over)} longer than booked
                  </legend>
                  <p className="text-muted">They were due to leave on {fmtDate(facts.due_day)}.</p>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`extra-${occupancyId}`}
                      checked={charge}
                      disabled={facts.extra_problem !== null}
                      onChange={() => setCharge(true)}
                    />
                    Charge for {over === 1 ? 'the extra night' : 'the extra nights'}
                    {facts.extra_amount !== null && ` — ${formatMoney(facts.extra_amount, facts.currency)}`}
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`extra-${occupancyId}`}
                      checked={!charge}
                      onChange={() => setCharge(false)}
                    />
                    Don’t charge
                  </label>
                  {facts.extra_problem && <p className="text-xs text-terra">Can’t be charged: {facts.extra_problem}</p>}
                </fieldset>
              )}
              {facts.nights_unused > 0 && (
                <p className="rounded-md bg-cream-2 p-3">
                  Leaving {nightsText(facts.nights_unused)} early — they were booked until {fmtDate(facts.due_day)}. The
                  price stays as agreed. To charge less, change the leaving day on the booking first: it can’t be
                  changed after check-out.
                </p>
              )}
              {owes > 0 ? (
                <p className="rounded-md bg-terra/5 p-3 text-terra">
                  <strong>{formatMoney(owes, facts.currency)}</strong> still to pay. If they go now, it stays on the books
                  as owed.
                </p>
              ) : (
                <p className="text-muted">Nothing left to pay.</p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                {owes > 0 && onTakePayment && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setFacts(null);
                      onTakePayment();
                    }}
                  >
                    Open booking to take payment
                  </Button>
                )}
                <Button variant="primary" disabled={busy} onClick={confirm}>
                  {checkOut.isPending && <Spinner className="text-white" />}
                  {owes > 0 ? 'Check out — they’ll pay later' : 'Check out'}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function nightsText(n: number): string {
  return `${n} night${n === 1 ? '' : 's'}`;
}
