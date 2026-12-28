import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import type { NeedsAnswerRow } from '@/lib/api/stays';
import { formatMoney } from '@/lib/utils/money';
import { useAuthStore } from '@/store/auth';
import { NeedsAnswerList } from './NeedsAnswerList';
import { useAnswerMany, type BulkAnswer } from './hooks';

interface Props {
  rows: NeedsAnswerRow[];
}

/** A backlog must not push today's own departures and arrivals off the screen. */
const AT_FIRST = 5;

/**
 * (091) The list, plus answering several at once: a month of forgotten bookings is one minute's
 * work instead of one drawer each. Someone still checked in is never tickable — they have to be
 * checked out on their own, because the unit, its cleaning and the extra nights hang off that.
 */
export function NeedsAnswerSection({ rows }: Props) {
  const canAnswer = useAuthStore((s) => s.hasPerm('reservations.update'));
  const answerMany = useAnswerMany();
  const [all, setAll] = useState(false);
  const [ticking, setTicking] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [asking, setAsking] = useState<BulkAnswer | null>(null);
  const [failed, setFailed] = useState<{ id: string; guest_name: string; why: string }[]>([]);

  // Finished stays first: they are the backlog this is for.
  const finished = rows.filter((r) => r.question === 'PAST_STAY');
  const tickable = [...finished, ...rows.filter((r) => r.question === 'MISSED_ARRIVAL')];
  // Re-read from the live list: a booking somebody else just answered drops out of the ticks.
  const ticked = tickable.filter((r) => ids.includes(r.id));
  // "They stayed" is only true of a stay that is over; the others may still arrive.
  const notOver = ticked.filter((r) => r.question === 'MISSED_ARRIVAL');
  const paid = ticked.filter((r) => r.paid_amount > 0);
  const shown = ticking ? tickable : all ? rows : rows.slice(0, AT_FIRST);

  /** Changing the ticks changes what the question is about, so it has to be asked again. */
  function tick(next: string[]) {
    setAsking(null);
    setIds(next);
  }

  function stop() {
    setTicking(false);
    setIds([]);
    setAsking(null);
  }

  async function send() {
    if (!asking || !ticked.length || answerMany.isPending) return;
    const result = await answerMany.mutateAsync({
      answer: asking,
      bookings: ticked.map((r) => ({ id: r.id, guest_name: r.guest_name })),
    });
    setFailed(result.failed);
    if (result.failed.length) {
      setIds(result.failed.map((f) => f.id));
      setAsking(null);
    } else stop();
  }

  return (
    <>
      {canAnswer && tickable.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 pb-1">
          {!ticking ? (
            <Button size="sm" variant="outline" onClick={() => setTicking(true)}>
              Answer several at once
            </Button>
          ) : (
            <>
              {ticked.length > 0 ? (
                <Button size="sm" variant="ghost" disabled={answerMany.isPending} onClick={() => tick([])}>
                  Untick all
                </Button>
              ) : (
                finished.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => tick(finished.map((r) => r.id))}>
                    Tick all finished stays ({finished.length})
                  </Button>
                )
              )}
              <Button size="sm" variant="primary" disabled={!ticked.length || notOver.length > 0 || answerMany.isPending} onClick={() => setAsking('stayed')}>
                They all stayed
              </Button>
              <Button size="sm" variant="outline" disabled={!ticked.length || answerMany.isPending} onClick={() => setAsking('never')}>
                None of them came
              </Button>
              <Button size="sm" variant="ghost" disabled={answerMany.isPending} onClick={stop}>
                Cancel
              </Button>
              <span className="text-xs text-muted">{ticked.length} ticked</span>
            </>
          )}
        </div>
      )}
      {ticking && notOver.length > 0 && (
        <p className="pb-1 text-xs text-terra">
          {notOver.length === 1 ? `${notOver[0]!.guest_name}’s stay isn’t` : `${notOver.length} of the ticked stays aren’t`} over yet. Untick {notOver.length === 1 ? 'it' : 'them'} to use “They all stayed”.
        </p>
      )}
      {asking && ticked.length > 0 && (
        <div role="alertdialog" aria-label="Check before saving" className="mb-2 rounded-md border border-terra/40 bg-terra/5 p-4 text-sm text-ink">
          <p>
            {asking === 'stayed'
              ? `Record that ${countOf(ticked.length)} stayed, on the dates they booked? Anything they haven’t paid will show as owed.`
              : `Record that ${countOf(ticked.length)} never came? They won’t be charged.`}
          </p>
          {asking === 'never' && paid.length > 0 && (
            <p className="mt-1 text-terra">
              Careful: {paid.map((r) => `${r.guest_name} paid ${formatMoney(r.paid_amount)}`).join(', ')}. That money stays on the booking until someone refunds it.
            </p>
          )}
          <p className="mt-1 text-xs text-muted">You can undo any of them for 7 days, from the booking.</p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="primary" disabled={answerMany.isPending} onClick={send}>
              {answerMany.isPending && <Spinner className="h-4 w-4 text-cream" />}
              {asking === 'stayed' ? 'Yes, they stayed' : 'Yes, they never came'}
            </Button>
            <Button size="sm" variant="ghost" disabled={answerMany.isPending} onClick={() => setAsking(null)}>
              Go back
            </Button>
          </div>
        </div>
      )}
      {failed.length > 0 && (
        <ul role="alert" className="mb-2 rounded-md border border-line bg-paper p-3 text-xs text-terra">
          {failed.map((f) => (
            <li key={f.id}>
              Not saved — {f.guest_name}: {f.why}
            </li>
          ))}
        </ul>
      )}
      <NeedsAnswerList
        rows={shown}
        ticks={
          ticking
            ? {
                ids,
                disabled: answerMany.isPending,
                toggle: (id) => tick(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]),
              }
            : undefined
        }
      />
      {!ticking && rows.length > AT_FIRST && (
        <Button variant="ghost" className="mt-2" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </Button>
      )}
    </>
  );
}

const countOf = (n: number) => (n === 1 ? 'this guest' : `these ${n} guests`);
