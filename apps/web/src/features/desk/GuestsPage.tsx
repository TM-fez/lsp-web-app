import { useState } from 'react';
import { ChevronRight, Plus, RotateCw, Search, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { EmptyState } from '@/components/ui/empty-state';
import { useAuthStore } from '@/store/auth';
import { useGuests } from '@/features/guests/hooks';
import { GuestFormDrawer } from '@/features/guests/GuestFormDrawer';
import { useDeskPanels } from './panels';
import { useDebounced } from './useDebounced';

/**
 * (Desk) Guests — type a name, tap the guest, and their whole history opens: how to reach them,
 * their stays, and "book a stay" with them already chosen. Marketing segments and the import
 * tools stay in the full portal; this is the front desk's address book.
 */
export function GuestsPage() {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const { openGuest } = useDeskPanels();
  const [input, setInput] = useState('');
  const search = useDebounced(input.trim(), 300);
  const [adding, setAdding] = useState(false);

  const query = useGuests({ search: search || undefined });
  const guests = query.data?.pages.flatMap((p) => p.data) ?? [];
  const total = query.data?.pages[0]?.total ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl text-ink">Guests</h1>
          <p className="text-sm text-slate-500">
            {query.data ? `${total} guest${total === 1 ? '' : 's'}${search ? ' match' : ''}` : 'Everyone who has stayed or asked'} · tap a guest to see their stays.
          </p>
        </div>
        {hasPerm('crm.contacts.create') && (
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" /> Add guest
          </Button>
        )}
      </header>

      <div className="relative w-full sm:w-80">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
        <Input
          placeholder="Search name, email or company"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          className="pl-8"
          autoFocus
        />
      </div>

      {query.isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner className="h-6 w-6" />
        </div>
      ) : query.isError ? (
        <EmptyState
          title="Guests didn’t load"
          description="The connection to the server dropped. Check the internet here, then try again."
          action={
            <Button variant="outline" onClick={() => query.refetch()}>
              <RotateCw className="h-4 w-4" /> Try again
            </Button>
          }
        />
      ) : guests.length === 0 ? (
        <EmptyState
          icon={<Users className="h-8 w-8" />}
          title={search ? 'No guest matches that search' : 'No guests yet'}
          description={
            search
              ? 'Check the spelling, or try their email or company instead. If they are new, add them as a guest.'
              : 'Guests appear here as soon as someone books or is added. Use “Add guest” to start.'
          }
        />
      ) : (
        <div className="rounded-md border border-line bg-paper px-3">
          {guests.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => openGuest(g.id)}
              className="group flex w-full items-center gap-4 border-b border-line px-1 py-3 text-left last:border-b-0 hover:bg-cream-2/60"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-lg text-ink">{g.name}</div>
                <div className="truncate text-[12px] text-muted">
                  {[g.phone, g.email, g.company].filter(Boolean).join(' · ') || 'No contact details yet'}
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5" />
            </button>
          ))}
        </div>
      )}

      {query.hasNextPage && (
        <Button variant="outline" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
          {query.isFetchingNextPage ? 'Loading…' : 'Show more guests'}
        </Button>
      )}

      <GuestFormDrawer open={adding} onOpenChange={setAdding} />
    </div>
  );
}
