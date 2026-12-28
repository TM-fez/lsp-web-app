import { useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { dayLabel } from '@/features/desk/util';
import type { GroupAnswer, GroupAnswerRow, NeedsAnswerRow } from '@/lib/api/stays';
import { formatMoney } from '@/lib/utils/money';
import { useAnswerMany, useAnswerPreview, useUndoMany } from './hooks';

interface Props {
  answer: GroupAnswer;
  /** The ticked bookings as they were when the button was pressed. */
  bookings: NeedsAnswerRow[];
  /** `answered` = something was recorded, so the ticks have done their job. */
  onClose: (answered: boolean) => void;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * (Group answers) One answer for several old bookings. The server says first what the press would
 * do to each — who still owes, which ones it won't touch and why — then does it, and the same box
 * keeps an Undo for the whole press. Without it, a mistake over twenty bookings that have just
 * left the list would mean finding all twenty again by name.
 */
export function GroupAnswerDrawer({ answer, bookings, onClose }: Props) {
  const answerMany = useAnswerMany();
  const undoMany = useUndoMany();
  const [result, setResult] = useState<GroupAnswerRow[] | null>(null);
  const [undone, setUndone] = useState<GroupAnswerRow[] | null>(null);
  const ids = bookings.map((b) => b.id);
  const preview = useAnswerPreview(ids, answer, result === null && !answerMany.isPending);

  const stayed = answer === 'STAYED';
  const rows = result ?? preview.data ?? [];
  const going = rows.filter((r) => r.left_out === null);
  const left = rows.filter((r) => r.left_out !== null);
  const owing = going.filter((r) => r.owed_amount > 0);
  const owed = owing.reduce((sum, r) => sum + r.owed_amount, 0);
  const busy = answerMany.isPending || undoMany.isPending;

  const close = () => onClose(result !== null);

  const inFlight = useRef(false);
  async function once(run: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await run();
    } catch {
      /* hook surfaces the error toast; the list behind re-reads what really happened */
    } finally {
      inFlight.current = false;
    }
  }
  // Only the ones shown as going ahead are sent: a booking listed under "left" stays left.
  const confirm = () =>
    once(async () => {
      const done = await answerMany.mutateAsync({ ids: going.map((r) => r.id), answer });
      setResult([...done, ...left]);
    });
  const undo = () => once(async () => setUndone(await undoMany.mutateAsync(going.map((r) => r.id))));

  const notUndone = undone?.filter((r) => r.left_out !== null) ?? [];

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <span className="font-display text-2xl font-normal text-ink">
              {undone ? 'Undone' : result ? 'Done' : stayed ? 'They all stayed?' : 'None of them came?'}
            </span>
          </DialogTitle>
          <DialogDescription>
            {undone
              ? 'What was put back is under “Needs an answer” again.'
              : result
                ? 'The rest of Today has caught up.'
                : stayed
                  ? 'Each one is recorded as a finished stay on the days it was booked for. If somebody left early or stayed longer, answer that booking on its own.'
                  : 'Each one is recorded as a guest who didn’t arrive. Nothing is owed on them any more.'}
          </DialogDescription>
        </DialogHeader>

        {undone ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-char">{plural(undone.length - notUndone.length, 'booking')} put back as before.</p>
            <LeftOut title="Couldn’t be put back" rows={notUndone} bookings={bookings} />
            <Button variant="primary" className="self-start" onClick={close}>Close</Button>
          </div>
        ) : !result && preview.isError ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-terra">Couldn’t check these bookings, so nothing has been changed.</p>
            <Button variant="outline" onClick={() => preview.refetch()}>Try again</Button>
          </div>
        ) : !result && !preview.data ? (
          <div className="flex items-center gap-2 text-sm text-muted">
            <Spinner className="h-4 w-4" /> Checking each booking…
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {going.length > 0 && (
              <div>
                <h3 className="text-sm font-medium text-ink">
                  {result ? (stayed ? 'Recorded: they stayed' : 'Recorded: never came') : stayed ? 'Will be recorded as stayed' : 'Will be recorded as never came'} ({going.length})
                </h3>
                <ul>
                  {going.map((r) => (
                    <Line key={r.id} booking={bookings.find((b) => b.id === r.id)}>
                      {r.owed_amount > 0 && <span className="shrink-0 text-sm text-terra">owes {formatMoney(r.owed_amount)}</span>}
                    </Line>
                  ))}
                </ul>
              </div>
            )}
            {owing.length > 0 && (
              <p className="rounded-md border border-line bg-cream-2/50 p-3 text-sm text-char">
                {plural(owing.length, 'guest')} still {owing.length === 1 ? 'owes' : 'owe'} <strong>{formatMoney(owed)}</strong>
                {owing.length > 1 && ' in all'}. It stays on {owing.length === 1 ? 'the bill' : 'their bills'} until somebody records the payment.
              </p>
            )}
            <LeftOut title="Left for you to answer one by one" rows={left} bookings={bookings} />

            {result ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" onClick={close} disabled={busy}>Close</Button>
                {going.length > 0 && (
                  <Button variant="outline" onClick={undo} disabled={busy}>
                    {undoMany.isPending && <Spinner className="h-4 w-4" />} Undo {going.length === 1 ? 'it' : `all ${going.length}`}
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {going.length > 0 && (
                  <Button variant="primary" onClick={confirm} disabled={busy}>
                    {answerMany.isPending && <Spinner className="h-4 w-4 text-cream" />}
                    Yes, {going.length === 1 ? 'they' : `all ${going.length}`} {stayed ? 'stayed' : 'never came'}
                  </Button>
                )}
                <Button variant="ghost" onClick={close} disabled={busy}>Go back</Button>
              </div>
            )}
            {going.length > 0 && (
              <p className="text-xs text-muted">You can also undo any one of them from its booking, for 7 days.</p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function LeftOut({ title, rows, bookings }: { title: string; rows: GroupAnswerRow[]; bookings: NeedsAnswerRow[] }) {
  if (rows.length === 0) return null;
  return (
    <div>
      <h3 className="text-sm font-medium text-ink">{title} ({rows.length})</h3>
      <ul>
        {rows.map((r) => (
          <Line key={r.id} booking={bookings.find((b) => b.id === r.id)} note={r.left_out} />
        ))}
      </ul>
    </div>
  );
}

function Line({ booking, note, children }: { booking?: NeedsAnswerRow; note?: string | null; children?: ReactNode }) {
  if (!booking) return null;
  return (
    <li className="flex items-start justify-between gap-3 border-b border-line py-2 last:border-b-0">
      <div className="min-w-0">
        <div className="truncate text-sm text-ink">{booking.guest_name}</div>
        <div className="text-xs text-muted">
          {booking.room_code} · {dayLabel(booking.check_in_date)} → {dayLabel(booking.check_out_date)}
        </div>
        {note && <div className="text-xs text-terra">{note}</div>}
      </div>
      {children}
    </li>
  );
}
