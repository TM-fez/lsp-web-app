import { useRef, useState } from 'react';
import { AmountError } from '@/components/ui/amount-error';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useTakeCash } from '@/features/cash/hooks';
import type { ChargeKind } from '@/lib/api/stays';
import { useSubmitKey } from '@/lib/useSubmitKey';
import { formatMoney, isPulaAmount, pulaToThebe } from '@/lib/utils/money';
import { useAddCharge, useSetStayPrice, useWriteOff } from './hooks';
import { CHARGE_KINDS, needsWords } from './util';

interface FormProps {
  reservationId: string;
  onDone: () => void;
}

/** "10.50" as thebe, or null while it isn't an amount above zero. */
function amountOf(text: string): number | null {
  if (!text.trim() || !isPulaAmount(text)) return null;
  const thebe = pulaToThebe(text);
  return thebe > 0 ? thebe : null;
}

/** Laundry, an extra clean, a broken lamp — straight on the guest's one bill. */
export function AddChargeForm({ reservationId, onDone }: FormProps) {
  const add = useAddCharge();
  const key = useSubmitKey();
  const [kind, setKind] = useState<ChargeKind>('LAUNDRY');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const thebe = amountOf(amount);
  const missingWords = needsWords(kind) && !description.trim();

  return (
    <SmallForm
      busy={add.isPending}
      valid={thebe !== null && !missingWords}
      submitLabel={thebe ? `Add ${formatMoney(thebe)} to the bill` : 'Add to the bill'}
      onSubmit={async () => {
        await add.mutateAsync({ id: reservationId, input: { kind, amount: thebe!, description: description.trim() || undefined }, key: key.current() });
        key.renew();
        onDone();
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="charge-kind">What is it for?</Label>
        <Select id="charge-kind" value={kind} onChange={(e) => setKind(e.target.value as ChargeKind)}>
          {CHARGE_KINDS.map((k) => (
            <option key={k.value} value={k.value}>{k.label}</option>
          ))}
        </Select>
      </div>
      <AmountBox id="charge-amount" label="How much? (pula, VAT included)" value={amount} onChange={setAmount} />
      <div className="flex flex-col gap-1">
        <Label htmlFor="charge-words">{needsWords(kind) ? 'What happened?' : 'Details (optional)'}</Label>
        <Input
          id="charge-words"
          maxLength={200}
          placeholder={kind === 'DAMAGE' ? 'e.g. Broken bedside lamp' : ''}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
    </SmallForm>
  );
}

/** Cash put in this person's hand. They hold it until somebody else counts it. */
export function TakeCashForm({ reservationId, onDone }: FormProps) {
  const take = useTakeCash();
  const key = useSubmitKey();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const thebe = amountOf(amount);

  return (
    <SmallForm
      busy={take.isPending}
      valid={thebe !== null}
      submitLabel={thebe ? `I have ${formatMoney(thebe)} in cash` : 'Record the cash'}
      onSubmit={async () => {
        await take.mutateAsync({ reservation_id: reservationId, amount: thebe!, note: note.trim() || undefined, key: key.current() });
        key.renew();
        onDone();
      }}
    >
      <p className="text-xs text-muted">
        It counts as paid on the guest’s bill, and shows as cash you are holding until Accounts counts it.
      </p>
      <AmountBox id="cash-amount" label="How much cash did they give you?" value={amount} onChange={setAmount} />
      <div className="flex flex-col gap-1">
        <Label htmlFor="cash-note">Note (optional)</Label>
        <Input id="cash-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </SmallForm>
  );
}

/** A manager's own price per night. Extras stay on top; any discount is replaced. */
export function SetPriceForm({ reservationId, nights, extras, onDone }: FormProps & { nights: number; extras: number }) {
  const set = useSetStayPrice();
  const key = useSubmitKey();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const thebe = amountOf(amount);

  return (
    <SmallForm
      busy={set.isPending}
      valid={thebe !== null && !!reason.trim()}
      submitLabel="Set this price"
      onSubmit={async () => {
        await set.mutateAsync({ id: reservationId, amount: thebe!, reason: reason.trim(), key: key.current() });
        key.renew();
        onDone();
      }}
    >
      <AmountBox id="price-amount" label="Price per night (pula, VAT included)" value={amount} onChange={setAmount} />
      {thebe !== null && (
        <p className="text-sm text-ink">
          {nights} night{nights === 1 ? '' : 's'} × {formatMoney(thebe)}
          {extras > 0 && ` + ${formatMoney(extras)} extras`} = <strong>{formatMoney(nights * thebe + extras)}</strong>
        </p>
      )}
      <ReasonBox id="price-reason" value={reason} onChange={setReason} hint="This replaces any discount on the booking." />
    </SmallForm>
  );
}

/** Give up on a debt, in part or in full. Admin only, and listed under Money → Overrides. */
export function WriteOffForm({ reservationId, owed, onDone }: FormProps & { owed: number }) {
  const off = useWriteOff();
  const key = useSubmitKey();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const thebe = amountOf(amount);
  const tooMuch = thebe !== null && thebe > owed;

  return (
    <SmallForm
      danger
      busy={off.isPending}
      valid={thebe !== null && !tooMuch && !!reason.trim()}
      submitLabel={thebe && !tooMuch ? `Write off ${formatMoney(thebe)}` : 'Write it off'}
      onSubmit={async () => {
        await off.mutateAsync({ id: reservationId, amount: thebe!, reason: reason.trim(), key: key.current() });
        key.renew();
        onDone();
      }}
    >
      <p className="text-xs text-muted">
        The guest owes {formatMoney(owed)}. What you write off stops being owed, and is listed under Money → Overrides.
      </p>
      <AmountBox id="off-amount" label="How much are you giving up on?" value={amount} onChange={setAmount} />
      {tooMuch && <p className="text-[11px] text-terra">That is more than the guest owes.</p>}
      <ReasonBox id="off-reason" value={reason} onChange={setReason} />
    </SmallForm>
  );
}

interface SmallFormProps {
  children: React.ReactNode;
  valid: boolean;
  busy: boolean;
  danger?: boolean;
  submitLabel: string;
  onSubmit: () => Promise<void>;
}

/** Shared shell. A ref, not `busy`, drops the second half of a double click. */
function SmallForm({ children, valid, busy, danger, submitLabel, onSubmit }: SmallFormProps) {
  const inFlight = useRef(false);
  return (
    <form
      className="flex flex-col gap-3 border-t border-line pt-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid || inFlight.current) return;
        inFlight.current = true;
        try {
          await onSubmit();
        } catch {
          /* hook surfaces the error toast */
        } finally {
          inFlight.current = false;
        }
      }}
    >
      {children}
      <Button type="submit" variant={danger ? 'danger' : 'primary'} className="min-h-11 self-start" disabled={!valid || busy}>
        {busy && <Spinner className="h-4 w-4 text-cream" />} {submitLabel}
      </Button>
    </form>
  );
}

function AmountBox({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} inputMode="decimal" placeholder="e.g. 150.00" value={value} onChange={(e) => onChange(e.target.value)} />
      <AmountError value={value} positive />
    </div>
  );
}

function ReasonBox({ id, value, onChange, hint }: { id: string; value: string; onChange: (v: string) => void; hint?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>Why?</Label>
      <Input id={id} maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} />
      {hint && <p className="text-[11px] text-muted">{hint}</p>}
    </div>
  );
}
