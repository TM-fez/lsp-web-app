import { useState } from 'react';
import { RotateCw, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Pager } from '@/components/ui/pager';
import { Spinner } from '@/components/ui/spinner';
import { useDeskPanels } from '@/features/desk/panels';
import { fmtDate } from '@/features/reservations/util';
import { formatMoney } from '@/lib/utils/money';
import { useOverrides } from './hooks';
import { OVERRIDE_LABEL } from './util';

/** (091) Money → Owed → Overrides: every time somebody changed what the app worked out, who, and why. */
export function OverridesPage() {
  const { openBooking } = useDeskPanels();
  const [page, setPage] = useState(1);
  const { data, isLoading, isError, refetch } = useOverrides(page);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-display text-4xl text-ink">Overrides</h1>
        <p className="text-sm text-slate-500">
          Every discount, waived extra, hand-set price, written-off debt and cash count that didn’t match — who did it, and why.
        </p>
      </div>
      {isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner className="h-6 w-6" />
        </div>
      ) : isError || !data ? (
        <EmptyState
          title="Overrides didn’t load"
          description="The connection to the server dropped. Check the internet here, then try again."
          action={
            <Button variant="outline" onClick={() => refetch()}>
              <RotateCw className="h-4 w-4" /> Retry
            </Button>
          }
        />
      ) : data.data.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-8 w-8" />}
          title="Nothing has been changed by hand"
          description="Every price and payment is as the app worked it out. The first discount, waived extra or write-off will be listed here."
        />
      ) : (
        <ul className="rounded-md border border-line bg-paper px-4">
          {data.data.map((r) => (
            <li key={`${r.kind}-${r.id}`} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1 border-b border-line py-3 last:border-0">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={r.kind === 'WRITE_OFF' || r.kind === 'CASH_DIFFERENCE' ? 'rose' : 'slate'}>{OVERRIDE_LABEL[r.kind]}</Badge>
                  {r.reservation_id && (
                    <button type="button" className="text-sm text-ink underline-offset-2 hover:underline" onClick={() => openBooking(r.reservation_id!)}>
                      {r.guest_name ?? 'Guest'} · {r.room_code ?? 'no unit'}
                    </button>
                  )}
                </div>
                {r.reason && <p className="mt-1 text-sm text-char">{r.reason}</p>}
                <p className="text-xs text-muted">
                  {r.by_name ?? 'Someone who has left'} · {fmtDate(r.at)}
                </p>
              </div>
              {r.amount !== null && r.amount !== 0 && (
                // Positive = money the business gave up; a price set higher, or cash over, is not that.
                <div className={r.amount > 0 ? 'tabnum text-terra' : 'tabnum text-forest'}>
                  {r.amount > 0 ? '−' : '+'}
                  {formatMoney(Math.abs(r.amount))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {data && <Pager page={page} limit={data.limit} total={data.total} onPage={setPage} />}
    </div>
  );
}
