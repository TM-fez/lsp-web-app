import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Banknote, Plus, Pencil, Trash2, Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useAuthStore } from '@/store/auth';
import { listProperties } from '@/lib/api/properties';
import { uploadFile, openFile } from '@/lib/api/files';
import { errMessage } from '@/lib/api/errors';
import { toast } from '@/store/toast';
import { formatMoney, pulaToThebe, thebeToPula } from '@/lib/utils/money';
import { newIdempotencyKey } from '@/lib/api/idempotency';
import { AmountError } from '@/components/ui/amount-error';
import { todayISO } from '@/lib/utils/date';
import { cn } from '@/lib/utils/cn';
import { useOperatingExpenses, useCreateOperatingExpense, useUpdateOperatingExpense, useDeleteOperatingExpense } from './hooks';
import { RecurringView } from './RecurringView';
import type { OperatingExpense, OperatingExpenseCategory } from '@/types';

const CATEGORIES: OperatingExpenseCategory[] = ['RENT', 'PAYROLL', 'UTILITIES', 'MARKETING', 'INSURANCE', 'SUPPLIES', 'SOFTWARE', 'OTHER'];
const catLabel = (c: OperatingExpenseCategory) => c.charAt(0) + c.slice(1).toLowerCase();
const catTone: Record<OperatingExpenseCategory, 'slate' | 'green' | 'amber' | 'blue'> = {
  RENT: 'blue', PAYROLL: 'green', UTILITIES: 'amber', MARKETING: 'blue',
  INSURANCE: 'slate', SUPPLIES: 'slate', SOFTWARE: 'slate', OTHER: 'slate',
};

interface FormState {
  category: OperatingExpenseCategory;
  description: string;
  vendor: string;
  amount: string;          // Pula
  incurred_on: string;     // YYYY-MM-DD
  property_id: string;     // '' = company-wide
  receipt_file_id: string | null;
  receipt_name: string | null;
}
const emptyForm = (): FormState => ({
  category: 'RENT', description: '', vendor: '', amount: '', incurred_on: todayISO(), property_id: '',
  receipt_file_id: null, receipt_name: null,
});

export function OperatingExpensesPage() {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const canCreate = hasPerm('opex.create');
  const canUpdate = hasPerm('opex.update');
  const canDelete = hasPerm('opex.delete');

  const [view, setView] = useState<'costs' | 'recurring'>('costs');
  const [category, setCategory] = useState<OperatingExpenseCategory | 'ALL'>('ALL');
  const { data, isLoading, isError, refetch } = useOperatingExpenses(category === 'ALL' ? {} : { category });
  const properties = useQuery({ queryKey: ['properties'], queryFn: listProperties });

  const create = useCreateOperatingExpense();
  const update = useUpdateOperatingExpense();
  const remove = useDeleteOperatingExpense();
  const busy = create.isPending || update.isPending || remove.isPending;

  // Dialog state — null = closed, 'new' = create, OperatingExpense = edit.
  const [editing, setEditing] = useState<OperatingExpense | 'new' | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());

  const openNew = () => { setForm(emptyForm()); setEditing('new'); };
  const openEdit = (e: OperatingExpense) => {
    setForm({
      category: e.category, description: e.description, vendor: e.vendor ?? '',
      amount: thebeToPula(e.amount), incurred_on: e.incurred_on.slice(0, 10),
      property_id: e.property_id ?? '',
      receipt_file_id: e.receipt_file_id, receipt_name: e.receipt_name,
    });
    setEditing(e);
  };

  const canUploadFiles = hasPerm('files.create');
  const canViewFiles = hasPerm('files.read');
  const [uploading, setUploading] = useState(false);

  const onPickReceipt = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const up = await uploadFile(file);
      setForm((f) => ({ ...f, receipt_file_id: up.id, receipt_name: up.original_name }));
    } catch (err) {
      toast.error(errMessage(err));
    } finally {
      setUploading(false);
    }
  };

  const thebe = pulaToThebe(form.amount);
  const valid = form.description.trim().length > 0 && !Number.isNaN(thebe) && thebe > 0 && /^\d{4}-\d{2}-\d{2}$/.test(form.incurred_on);

  // (Re-test 3) A fast double click fired two creates before `busy` re-rendered the
  // button disabled — two identical cost rows. A ref is set synchronously, so the second
  // click in the same tick is dropped.
  const inFlight = useRef(false);
  // One Idempotency-Key per cost being entered: a retry of the same click replays the first
  // instead of adding the cost twice. Renewed whenever the dialog opens and after each save.
  const createKey = useRef('');
  useEffect(() => {
    if (editing === 'new') createKey.current = newIdempotencyKey();
  }, [editing]);
  const submit = (andAnother = false) => {
    if (!valid || inFlight.current) return;
    inFlight.current = true;
    const done = () => { inFlight.current = false; };
    const payload = {
      category: form.category,
      description: form.description.trim(),
      vendor: form.vendor.trim() || null,
      amount: thebe,
      incurred_on: form.incurred_on,
      property_id: form.property_id || null,
      receipt_file_id: form.receipt_file_id,
    };
    if (editing === 'new') {
      create.mutate({ input: payload, idempotencyKey: createKey.current }, {
        onSettled: done,
        onSuccess: () => {
          // The next cost in "save & add another" is a NEW request, so it gets a new key.
          createKey.current = newIdempotencyKey();
          if (andAnother) {
            // keep the dialog open for rapid entry; carry date + category forward
            setForm((f) => ({ ...emptyForm(), category: f.category, incurred_on: f.incurred_on }));
          } else {
            setEditing(null);
          }
        },
      });
    } else if (editing) {
      update.mutate({ id: editing.id, input: payload }, { onSettled: done, onSuccess: () => setEditing(null) });
    } else {
      done();
    }
  };

  const rows = data ?? [];
  const total = rows.reduce((s, e) => s + e.amount, 0);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex animate-rise flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <div className="mb-3 flex items-center gap-3 text-[11px] uppercase tracking-[0.28em] text-muted">
            <span className="h-px w-10 bg-ink" /> Finance · Gaborone
          </div>
          <h1 className="font-display text-4xl text-ink sm:text-5xl">Operating costs</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            The bills for running the business — rent, payroll, utilities, supplies. You add these yourself.
            {/* The P&L adds repairs from the repair itself, so typing one here would count it twice. */}
            {hasPerm('expenses.read') && (
              <> A contractor’s bill for a repair is already under <Link to="/expenses" className="text-forest underline underline-offset-2">Repair costs</Link>, so don’t add it here as well.</>
            )}
          </p>
        </div>
        <div className="flex items-end gap-4">
          {view === 'costs' && rows.length > 0 && (
            <div className="text-right">
              <div className="text-[11px] uppercase tracking-[0.18em] text-muted">Shown</div>
              <div className="font-display text-3xl tabnum text-ink">{formatMoney(total)}</div>
            </div>
          )}
          {view === 'costs' && canCreate && (
            <Button variant="primary" className="shrink-0 whitespace-nowrap" onClick={openNew}><Plus className="mr-1.5 h-4 w-4" />Add cost</Button>
          )}
        </div>
      </header>

      <div className="flex gap-2">
        {(['costs', 'recurring'] as const).map((v) => (
          <button key={v} type="button" onClick={() => setView(v)}
            className={cn('rounded-full border px-4 py-1.5 text-xs transition-[background-color,color,border-color] duration-300',
              view === v ? 'border-forest bg-forest text-cream' : 'border-line bg-paper text-char hover:border-ink')}>
            {v === 'costs' ? 'Costs' : 'Recurring'}
          </button>
        ))}
      </div>

      {view === 'recurring' ? <RecurringView /> : (
      <>
      <div className="flex flex-wrap gap-2">
        {(['ALL', ...CATEGORIES] as const).map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCategory(c)}
            className={cn(
              'rounded-full border px-3.5 py-1.5 text-xs transition-[background-color,color,border-color] duration-300',
              category === c ? 'border-forest bg-forest text-cream' : 'border-line bg-paper text-char hover:border-ink',
            )}
          >
            {c === 'ALL' ? 'All' : catLabel(c)}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="flex h-40 items-center justify-center"><Spinner className="h-6 w-6" /></div>
      ) : isError ? (
        <EmptyState title="Couldn’t load costs" description="The server didn’t respond. Try again."
          action={<Button variant="outline" onClick={() => refetch()}>Retry</Button>} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<Banknote className="h-8 w-8" />} title="No operating costs"
          description="Add rent, payroll, utilities and other overheads so the P&L reflects true margin."
          action={canCreate ? <Button variant="primary" onClick={openNew}>Add the first cost</Button> : undefined} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-paper">
          <table className="min-w-[40rem] whitespace-nowrap md:whitespace-normal w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.18em] text-muted">
                <th className="px-4 py-3.5 font-medium">Date</th>
                <th className="px-4 py-3.5 font-medium">Category</th>
                <th className="px-4 py-3.5 font-medium">Description</th>
                <th className="px-4 py-3.5 font-medium">Property</th>
                <th className="px-4 py-3.5 text-right font-medium">Amount</th>
                <th className="px-4 py-3.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className="border-b border-line transition-colors duration-300 last:border-0 hover:bg-cream-2">
                  <td className="px-4 py-3.5 tabnum text-muted">{e.incurred_on.slice(0, 10)}</td>
                  <td className="px-4 py-3.5"><Badge tone={catTone[e.category]}>{catLabel(e.category)}</Badge></td>
                  <td className="px-4 py-3.5 text-ink">
                    {e.description}
                    {e.vendor && <span className="block text-xs text-muted">{e.vendor}</span>}
                    {e.receipt_file_id && canViewFiles && (
                      <button type="button" onClick={() => openFile(e.receipt_file_id!).catch(() => toast.error('Could not open receipt'))}
                        className="mt-1 inline-flex items-center gap-1 text-xs text-forest hover:underline">
                        <Paperclip className="h-3 w-3" /> Receipt
                      </button>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-muted">{e.property_name ?? 'Company-wide'}</td>
                  <td className="px-4 py-3.5 text-right tabnum text-ink">{formatMoney(e.amount, e.currency)}</td>
                  <td className="px-4 py-3.5">
                    <div className="flex justify-end gap-1.5">
                      {canUpdate && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => openEdit(e)} aria-label="Edit"><Pencil className="h-3.5 w-3.5" /></Button>
                      )}
                      {canDelete && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => { if (confirm('Remove this cost?')) remove.mutate(e.id); }} aria-label="Delete"><Trash2 className="h-3.5 w-3.5" /></Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing === 'new' ? 'Add operating cost' : 'Edit operating cost'}</DialogTitle>
            <DialogDescription>Recorded against the period’s P&amp;L. Enter the amount in Pula.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="oe-cat">Category</Label>
              <Select id="oe-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as OperatingExpenseCategory })}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="oe-date">Date</Label>
              <Input id="oe-date" type="date" value={form.incurred_on} onChange={(e) => setForm({ ...form, incurred_on: e.target.value })} />
            </div>
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="oe-desc">Description</Label>
              <Input id="oe-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="e.g. Monthly rent — Village" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="oe-amount">Amount (Pula)</Label>
              <Input id="oe-amount" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="0.00" />
              <AmountError value={form.amount} positive />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="oe-prop">Property</Label>
              <Select id="oe-prop" value={form.property_id} onChange={(e) => setForm({ ...form, property_id: e.target.value })}>
                <option value="">Company-wide</option>
                {(properties.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </div>
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="oe-vendor">Vendor <span className="text-muted">(optional)</span></Label>
              <Input id="oe-vendor" value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} placeholder="e.g. BPC" />
            </div>
            {canUploadFiles && (
              <div className="col-span-2 flex flex-col gap-1.5">
                <Label>Receipt <span className="text-muted">(optional — image or PDF)</span></Label>
                {form.receipt_file_id ? (
                  <div className="flex items-center gap-2 text-sm">
                    <Paperclip className="h-4 w-4 text-muted" />
                    <span className="text-ink">{form.receipt_name ?? 'Attached'}</span>
                    <button type="button" className="text-xs text-terra hover:underline"
                      onClick={() => setForm({ ...form, receipt_file_id: null, receipt_name: null })}>remove</button>
                  </div>
                ) : (
                  <input type="file" accept="image/*,application/pdf" disabled={uploading}
                    onChange={(e) => onPickReceipt(e.target.files?.[0])}
                    className="text-sm text-muted file:mr-3 file:rounded-md file:border file:border-line file:bg-paper file:px-3 file:py-1.5 file:text-char hover:file:border-ink" />
                )}
                {uploading && <span className="text-xs text-muted">Uploading…</span>}
              </div>
            )}
          </div>
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            {editing === 'new' && (
              <Button variant="outline" disabled={!valid || busy || uploading} onClick={() => submit(true)}>Save &amp; add another</Button>
            )}
            <Button variant="primary" disabled={!valid || busy || uploading} onClick={() => submit()}>
              {editing === 'new' ? 'Add cost' : 'Save changes'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      </>
      )}
    </div>
  );
}
