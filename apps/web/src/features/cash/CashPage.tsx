import { useRef, useState } from 'react';
import { Banknote, RotateCw } from 'lucide-react';
import { AmountError } from '@/components/ui/amount-error';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { fmtDate } from '@/features/reservations/util';
import type { CashHandover, CashHolder } from '@/lib/api/cash';
import { useSubmitKey } from '@/lib/useSubmitKey';
import { todayISO } from '@/lib/utils/date';
import { formatMoney, isPulaAmount, pulaToThebe } from '@/lib/utils/money';
import { useAuthStore } from '@/store/auth';
import { useBankCash, useCashBoard, useReceiveCash } from './hooks';

/**
 * (091) Money → Payments & cash → Cash: where every note is right now. With a person → counted by somebody else →
 * in the bank. Staff see only what they hold themselves; Accounts and managers see all of it.
 */
export function CashPage() {
  const me = useAuthStore((s) => s.user?.id);
  const canReceive = useAuthStore((s) => s.hasPerm('cash.receive'));
  const { data, isLoading, isError, refetch } = useCashBoard();
  const nothing = !!data && !data.in_hand.length && !data.to_bank.length && !data.banked.length;

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="font-display text-4xl text-ink">Cash</h1>
        <p className="text-sm text-slate-500">
          {canReceive
            ? 'Who is holding cash, what has been counted, and what went to the bank.'
            : 'The cash you are holding. Give it to Accounts or a manager, who counts it here.'}
        </p>
      </div>
      {isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner className="h-6 w-6" />
        </div>
      ) : isError || !data ? (
        <EmptyState
          title="Cash didn’t load"
          description="The connection to the server dropped. Check the internet here, then try again."
          action={
            <Button variant="outline" onClick={() => refetch()}>
              <RotateCw className="h-4 w-4" /> Retry
            </Button>
          }
        />
      ) : nothing ? (
        <EmptyState
          icon={<Banknote className="h-8 w-8" />}
          title={canReceive ? 'Nobody is holding any cash' : 'You aren’t holding any cash'}
          description="When a guest pays in cash and it is recorded, it shows here until it has been counted and banked."
        />
      ) : (
        <>
          <Part title="In somebody’s hand" empty="Nobody is holding cash.">
            {data.in_hand.map((h) => (
              <Holder key={h.user_id} holder={h} mine={h.user_id === me} canReceive={canReceive} />
            ))}
          </Part>
          {canReceive && (
            <>
              <ToBank handovers={data.to_bank} />
              <Part title="In the bank" empty="No deposits recorded yet.">
                {data.banked.map((d) => (
                  <Line key={d.id} amount={d.amount} title={`Slip ${d.reference}`} detail={`${fmtDate(d.deposited_on)} · ${d.created_by_name}`} />
                ))}
              </Part>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Part({ title, empty, children }: { title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section>
      <h2 className="mb-2 border-b border-ink/80 pb-2 font-display text-2xl text-ink">{title}</h2>
      {children.length ? children : <p className="py-2 text-sm text-faint">{empty}</p>}
    </section>
  );
}

function Line({ amount, title, detail, children }: { amount: number; title: string; detail: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line py-3 last:border-0">
      <div>
        <div className="text-ink">{title}</div>
        <div className="text-xs text-muted">{detail}</div>
      </div>
      <div className="flex items-center gap-4">
        <span className="tabnum font-display text-xl text-ink">{formatMoney(amount)}</span>
        {children}
      </div>
    </div>
  );
}

function Holder({ holder, mine, canReceive }: { holder: CashHolder; mine: boolean; canReceive: boolean }) {
  const receive = useReceiveCash();
  const key = useSubmitKey();
  const [counting, setCounting] = useState(false);
  const [counted, setCounted] = useState('');
  const [reason, setReason] = useState('');
  const thebe = counted.trim() && isPulaAmount(counted) ? pulaToThebe(counted) : null;
  const differs = thebe !== null && thebe !== holder.amount;
  const valid = thebe !== null && thebe >= 0 && (!differs || !!reason.trim());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || receive.isPending) return;
    try {
      await receive.mutateAsync({
        input: {
          from_user_id: holder.user_id, expected_amount: holder.amount, counted_amount: thebe!,
          difference_reason: differs ? reason.trim() : undefined,
        },
        key: key.current(),
      });
      key.renew();
      setCounting(false);
      setCounted('');
      setReason('');
    } catch {
      /* hook surfaces the error toast */
    }
  }

  return (
    <div className="border-b border-line last:border-0">
      <Line
        amount={holder.amount}
        title={mine ? 'You' : holder.name}
        detail={`${holder.payments} payment${holder.payments === 1 ? '' : 's'} · since ${fmtDate(holder.since)}`}
      >
        {canReceive &&
          (mine ? (
            <span className="text-xs text-muted">Someone else has to count yours</span>
          ) : (
            <Button size="sm" variant="outline" aria-expanded={counting} onClick={() => setCounting((v) => !v)}>
              Count and receive
            </Button>
          ))}
      </Line>
      {counting && (
        <form onSubmit={submit} className="mb-3 flex max-w-md flex-col gap-3 rounded-md border border-line bg-paper p-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`count-${holder.user_id}`}>How much did you count? (pula)</Label>
            <Input id={`count-${holder.user_id}`} inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} />
            <AmountError value={counted} />
          </div>
          {differs && (
            <div className="flex flex-col gap-1">
              <p className="text-sm text-terra">
                That is {formatMoney(Math.abs(thebe! - holder.amount))} {thebe! < holder.amount ? 'short' : 'over'}.
              </p>
              <Label htmlFor={`why-${holder.user_id}`}>What happened?</Label>
              <Input id={`why-${holder.user_id}`} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          )}
          <Button type="submit" variant="primary" className="self-start" disabled={!valid || receive.isPending}>
            I have this cash now
          </Button>
        </form>
      )}
    </div>
  );
}

function ToBank({ handovers }: { handovers: CashHandover[] }) {
  const bank = useBankCash();
  const key = useSubmitKey();
  // What was LEFT OUT, so cash counted while this is open is included, not silently missed.
  const [left, setLeft] = useState<string[]>([]);
  const [reference, setReference] = useState('');
  const [day, setDay] = useState(todayISO());
  const chosen = handovers.filter((h) => !left.includes(h.id));
  const total = chosen.reduce((sum, h) => sum + h.counted_amount, 0);
  const valid = chosen.length > 0 && !!reference.trim() && !!day && day <= todayISO();
  const inFlight = useRef(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || inFlight.current) return;
    inFlight.current = true;
    try {
      await bank.mutateAsync({ input: { handover_ids: chosen.map((h) => h.id), reference: reference.trim(), deposited_on: day }, key: key.current() });
      key.renew();
      setReference('');
      setLeft([]);
    } catch {
      /* hook surfaces the error toast */
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <section>
      <h2 className="mb-2 border-b border-ink/80 pb-2 font-display text-2xl text-ink">Counted, waiting for the bank</h2>
      {handovers.length === 0 ? (
        <p className="py-2 text-sm text-faint">Nothing is waiting to be banked.</p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div>
            {handovers.map((h) => (
              <label key={h.id} className="flex cursor-pointer items-center gap-3 border-b border-line py-3 last:border-0">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-forest"
                  checked={!left.includes(h.id)}
                  onChange={() => setLeft((now) => (now.includes(h.id) ? now.filter((x) => x !== h.id) : [...now, h.id]))}
                />
                <span className="flex-1">
                  <span className="block text-ink">From {h.from_name}</span>
                  <span className="block text-xs text-muted">
                    Counted by {h.received_by_name}, {fmtDate(h.received_at)}
                    {h.difference_reason && ` · expected ${formatMoney(h.expected_amount)}: ${h.difference_reason}`}
                  </span>
                </span>
                <span className="tabnum font-display text-xl text-ink">{formatMoney(h.counted_amount)}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-3 rounded-md border border-line bg-paper p-4">
            <div className="flex flex-col gap-1">
              <Label htmlFor="bank-ref">Number on the deposit slip</Label>
              <Input id="bank-ref" maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="bank-day">Banked on</Label>
              <Input id="bank-day" type="date" max={todayISO()} value={day} onChange={(e) => setDay(e.target.value)} />
            </div>
            <Button type="submit" variant="primary" disabled={!valid || bank.isPending}>
              Record {formatMoney(total)} banked
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
