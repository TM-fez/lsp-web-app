/**
 * (091) Long stays pay month by month: 28 nights or more, on the 1st, in advance.
 *
 * This is a SCHEDULE, not a set of invoices. The receivable invariant stays exactly as it was —
 * one open invoice per booking, equal to what the folio says is outstanding — because several
 * open invoices per booking is the bug Stage 1 removed. The schedule only says how much of that
 * one total should have been paid by today, which is what accounts chase.
 */
export const LONG_STAY_NIGHTS = 28;

export interface SchedulePart {
  /** The day this part falls due: arrival, then the 1st of each month. */
  due_on: string;
  nights: number;
  amount: number;
}

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Split `total` (thebe) over calendar months by nights. The parts always add up to `total`. */
export function monthlySchedule(checkIn: string, checkOut: string, total: number): SchedulePart[] {
  const start = Date.parse(`${checkIn}T00:00:00Z`);
  const end = Date.parse(`${checkOut}T00:00:00Z`);
  const allNights = Math.round((end - start) / DAY);
  if (allNights < LONG_STAY_NIGHTS) return [];

  const parts: SchedulePart[] = [];
  let from = start;
  let billed = 0;
  while (from < end) {
    const d = new Date(from);
    const to = Math.min(end, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    // Cumulative rounding: each part is "should be billed by now" minus "billed so far", so no
    // thebe is lost or invented however the months fall.
    const upTo = Math.round((total * Math.round((to - start) / DAY)) / allNights);
    parts.push({ due_on: iso(from), nights: Math.round((to - from) / DAY), amount: upTo - billed });
    billed = upTo;
    from = to;
  }
  return parts;
}

/** What should have been paid by `today`, and the next part still to come. */
export function scheduleStatus(parts: SchedulePart[], paid: number, today: string) {
  const dueByNow = parts.filter((p) => p.due_on <= today).reduce((sum, p) => sum + p.amount, 0);
  let covered = paid;
  let firstUnpaid: SchedulePart | null = null;
  for (const p of parts) {
    if (covered < p.amount) {
      firstUnpaid = p;
      break;
    }
    covered -= p.amount;
  }
  return { due_now: Math.max(0, dueByNow - paid), first_unpaid: firstUnpaid };
}
