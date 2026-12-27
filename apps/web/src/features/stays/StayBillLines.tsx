import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuthStore } from '@/store/auth';
import type { StayBill, StayCharge } from '@/lib/api/stays';
import { todayISO } from '@/lib/utils/date';
import { formatMoney } from '@/lib/utils/money';
import { cn } from '@/lib/utils/cn';
import { fmtDate } from '@/features/reservations/util';
import { useWaiveCharge } from './hooks';
import { chargeLabel } from './util';

interface Props {
  bill: StayBill;
  /** Nothing is owed on a cancelled booking or a no-show, so its lines are history only. */
  over: boolean;
}

/** What is on the bill besides the nights: extras, changes made by hand, and monthly parts. */
export function StayBillLines({ bill, over }: Props) {
  const canWaive = useAuthStore((s) => s.hasPerm('stay_charges.waive')) && !over;
  if (!bill.charges.length && !bill.adjustments.length && !bill.schedule.length) return null;
  return (
    <div className="flex flex-col gap-3 text-sm">
      {bill.charges.length > 0 && (
        <div>
          <div className="text-xs text-muted">Extras, already in the total</div>
          {bill.charges.map((c) => (
            <ChargeLine key={c.id} charge={c} canWaive={canWaive} />
          ))}
        </div>
      )}
      {bill.adjustments.map((a) => (
        <p key={a.id} className="text-xs text-muted">
          {a.kind === 'WRITE_OFF'
            ? `${formatMoney((a.old_total ?? 0) - a.new_total)} written off`
            : `Price set by hand: ${formatMoney(a.new_total)}`}
          {' — '}
          {a.reason} ({a.created_by_name ?? 'someone'}, {fmtDate(a.created_at)})
        </p>
      ))}
      {bill.schedule.length > 0 && (
        <div>
          <div className="text-xs text-muted">
            Paid month by month
            {bill.due_now > 0 && <span className="text-terra"> — {formatMoney(bill.due_now)} is due now</span>}
          </div>
          {bill.schedule.map((p) => (
            <div key={p.due_on} className="flex justify-between border-b border-line py-1 last:border-0">
              <span className={p.due_on <= todayISO() ? 'text-ink' : 'text-muted'}>
                {fmtDate(p.due_on)} · {p.nights} night{p.nights === 1 ? '' : 's'}
              </span>
              <span className="tabnum text-ink">{formatMoney(p.amount)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ChargeLine({ charge, canWaive }: { charge: StayCharge; canWaive: boolean }) {
  const waive = useWaiveCharge();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const gone = !!charge.waived_at;
  return (
    <div className="border-b border-line py-1.5 last:border-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className={cn('text-ink', gone && 'text-muted line-through')}>
          {chargeLabel(charge.kind)}
          {charge.description && ` — ${charge.description}`}
        </span>
        <span className={cn('tabnum shrink-0', gone ? 'text-muted line-through' : 'text-ink')}>{formatMoney(charge.amount)}</span>
      </div>
      <div className="flex items-center justify-between gap-3 text-[11px] text-muted">
        <span>
          {gone
            ? `Taken off by ${charge.waived_by_name ?? 'someone'}: ${charge.waive_reason}`
            : `Added by ${charge.created_by_name ?? 'someone'}, ${fmtDate(charge.created_at)}`}
        </span>
        {!gone && canWaive && !asking && (
          <button type="button" className="py-1 underline" onClick={() => setAsking(true)}>
            Take off
          </button>
        )}
      </div>
      {asking && !gone && (
        <form
          className="mt-1 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim() && !waive.isPending) waive.mutate({ chargeId: charge.id, reason: reason.trim() });
          }}
        >
          <Input aria-label="Why take it off?" placeholder="Why take it off?" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
          <Button type="submit" variant="outline" disabled={!reason.trim() || waive.isPending}>Take off</Button>
          <Button type="button" variant="ghost" onClick={() => setAsking(false)}>Keep</Button>
        </form>
      )}
    </div>
  );
}
