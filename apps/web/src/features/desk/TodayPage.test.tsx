import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useAuthStore } from '@/store/auth';
import { ROLE_PERMISSIONS } from '@/test/rolePermissions';
import type { CockpitBoard, CockpitGuestCard, CockpitUnit } from '@/types';
import { DeskPanelsContext, type DeskPanels } from './panels';

const checkIn = vi.fn();
const clean = vi.fn();
let board: CockpitBoard;

vi.mock('@/features/cockpit/hooks', () => ({
  useCockpitBoard: () => ({ data: board, isLoading: false, isError: false, refetch: vi.fn() }),
  useCheckIn: () => ({ mutate: checkIn, isPending: false }),
  useCheckOut: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCheckOutPreview: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useHousekeepingTransition: () => ({ mutate: clean, isPending: false }),
}));
vi.mock('@/features/cockpit/ActivityFeed', () => ({ ActivityFeed: () => null }));
vi.mock('./hooks', () => ({
  useLiveBookings: () => ({ data: { data: [], total: 0 }, isLoading: false }),
}));

let asked: NeedsAnswerRow[] = [];
let preview: GroupAnswerRow[] = [];
const answerMany = vi.fn();
const undoMany = vi.fn();
let cash: { in_hand: Array<{ user_id: string; amount: number }> } = { in_hand: [] };
vi.mock('@/features/stays/hooks', () => ({
  useNeedsAnswer: () => ({ data: asked, isLoading: false, isError: false, refetch: vi.fn() }),
  useAnswerPreview: () => ({ data: preview, isError: false, refetch: vi.fn() }),
  useAnswerMany: () => ({ mutateAsync: answerMany, isPending: false }),
  useUndoMany: () => ({ mutateAsync: undoMany, isPending: false }),
}));
vi.mock('@/features/cash/hooks', () => ({ useCashBoard: () => ({ data: cash }) }));

import type { GroupAnswerRow, NeedsAnswerRow } from '@/lib/api/stays';
import { TodayPage } from './TodayPage';

const TODAY = '2026-12-02';

const card = (over: Partial<CockpitGuestCard>): CockpitGuestCard => ({
  reservation_id: 'r1', occupancy_id: null, contact_id: 'c1',
  guest_name: 'Charity Chipondeni', room_id: 'rm1', room_name: 'B Block 2', room_code: 'B2',
  check_in_date: TODAY, check_out_date: '2026-12-04', status: 'CONFIRMED', source: 'WALK_IN',
  ...over,
});

const unit = (over: Partial<CockpitUnit>): CockpitUnit => ({
  room_id: 'rm1', name: 'B Block 2', code: 'B2', type: 'STUDIO' as CockpitUnit['type'],
  status: 'AVAILABLE', housekeeping_status: 'READY', capacity: 2,
  guest_name: null, occupancy_id: null, reservation_id: null, check_out_date: null,
  ...over,
});

const panels: DeskPanels = {
  openBooking: vi.fn(), openGuest: vi.fn(), openUnit: vi.fn(), newBooking: vi.fn(),
};

function renderToday() {
  return render(
    <MemoryRouter>
      <DeskPanelsContext.Provider value={panels}>
        <TodayPage />
      </DeskPanelsContext.Provider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  asked = [];
  cash = { in_hand: [] };
  useAuthStore.setState({
    accessToken: 't',
    user: { id: 'u', name: 'Kago Moeng', email: 'k@x', role: 'admin', permissions: ROLE_PERMISSIONS.admin } as never,
  });
  board = { date: TODAY, units: [unit({})], arrivals: [], in_house: [], departures: [], housekeeping_queue: [] };
});

describe('Desk · Today', () => {
  // The day runs leaving → cleaning → arriving: a unit has to be turned before anyone can
  // move in, so the list reads in that order rather than arrivals first.
  it('lists the day in the order it happens', () => {
    board.departures = [card({ reservation_id: 'out', occupancy_id: 'o1', guest_name: 'Neo Kgosi' })];
    board.arrivals = [card({ reservation_id: 'in', guest_name: 'Charity Chipondeni' })];
    renderToday();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.indexOf('Leaving')).toBeLessThan(headings.indexOf('Getting units ready'));
    expect(headings.indexOf('Getting units ready')).toBeLessThan(headings.indexOf('Arriving'));
  });

  it('checks a guest in from the line itself, without opening the booking', async () => {
    board.arrivals = [card({ reservation_id: 'res-9' })];
    renderToday();
    await userEvent.click(screen.getByRole('button', { name: 'Check in' }));
    expect(checkIn).toHaveBeenCalledWith('res-9');
    expect(panels.openBooking).not.toHaveBeenCalled();
  });

  // Said before the button is pressed: the arrival shows while its unit is still being cleaned.
  it('warns that an arrival’s unit is not ready yet', () => {
    board.units = [unit({ housekeeping_status: 'CLEANING' })];
    board.arrivals = [card({})];
    renderToday();
    expect(screen.getByText('B2 isn’t ready yet — it’s cleaning')).toBeInTheDocument();
  });

  it('opens the booking when the line is tapped, and the guest when their name is', async () => {
    board.arrivals = [card({ reservation_id: 'res-1', contact_id: 'guest-1' })];
    renderToday();
    await userEvent.click(screen.getByText('Charity Chipondeni'));
    expect(panels.openGuest).toHaveBeenCalledWith('guest-1');
    expect(panels.openBooking).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /^Open booking/ }));
    expect(panels.openBooking).toHaveBeenCalledWith('res-1');
  });

  it('offers the next cleaning step on a unit being turned', async () => {
    board.housekeeping_queue = [{
      task_id: 't1', room_id: 'rm1', room_name: 'B Block 2', room_code: 'B2', task_status: 'OPEN',
      housekeeping_status: 'DIRTY', assigned_to: null, occupancy_id: null,
      opened_at: `${TODAY}T06:00:00Z`, started_at: null, inspected_at: null,
    }];
    renderToday();
    const section = screen.getByRole('heading', { name: 'Getting units ready' }).closest('section')!;
    await userEvent.click(within(section).getByRole('button', { name: 'Start cleaning' }));
    expect(clean).toHaveBeenCalledWith({ roomId: 'rm1', action: 'start' });
  });

  it('hides Check in from a role that may not check guests in', () => {
    useAuthStore.setState({
      user: { id: 'u', name: 'X', email: 'x', role: 'x', permissions: ['cockpit.read', 'reservations.read'] } as never,
    });
    board.arrivals = [card({})];
    renderToday();
    expect(screen.queryByRole('button', { name: 'Check in' })).not.toBeInTheDocument();
  });

  it('says so plainly when there is nothing to do', () => {
    renderToday();
    expect(screen.getByText(/All caught up/)).toBeInTheDocument();
  });

  const question = (over: Partial<NeedsAnswerRow>): NeedsAnswerRow => ({
    id: 'q1', contact_id: 'c1', guest_name: 'Neo Kgosi', room_id: 'rm1', room_code: 'B2', room_name: 'B Block 2',
    check_in_date: '2026-11-28', check_out_date: '2026-11-30', status: 'CONFIRMED', source: 'DIRECT', occupancy_id: null,
    question: 'PAST_STAY', days_late: 4, paid_amount: 0, folio_total_amount: 100_000, closes_on: null, ...over,
  });

  it('asks about a stay nobody recorded, and each answer opens the booking on that question', async () => {
    asked = [question({ paid_amount: 10_000 })];
    renderToday();
    expect(screen.getByText(/This stay is over. Did they come\?.*BWP 100.00 paid/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'They stayed' }));
    expect(panels.openBooking).toHaveBeenCalledWith('q1', 'stayed');
    await userEvent.click(screen.getByRole('button', { name: 'Never came' }));
    expect(panels.openBooking).toHaveBeenCalledWith('q1', 'noshow');
    expect(screen.queryByText(/All caught up/)).not.toBeInTheDocument();
  });

  it('lists a missed arrival once — not under Arriving as well — and says when it closes by itself', async () => {
    board.arrivals = [card({ reservation_id: 'q1', guest_name: 'Neo Kgosi' })];
    asked = [question({ question: 'MISSED_ARRIVAL', days_late: 1, check_out_date: '2026-12-04', closes_on: '2026-12-04' })];
    renderToday();
    expect(screen.getAllByText('Neo Kgosi')).toHaveLength(1);
    expect(screen.getByText(/Closes by itself on Fri,? 4 Dec/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'They’re here' }));
    expect(checkIn).toHaveBeenCalledWith('q1');
  });

  it('keeps a backlog from burying the day: five, then the rest on request', async () => {
    asked = Array.from({ length: 7 }, (_, i) => question({ id: `q${i}` }));
    renderToday();
    expect(screen.getAllByRole('button', { name: 'They stayed' })).toHaveLength(5);
    await userEvent.click(screen.getByRole('button', { name: 'Show all 7' }));
    expect(screen.getAllByRole('button', { name: 'They stayed' })).toHaveLength(7);
  });

  it('calls a stay paid in full “paid”, not “part paid”', () => {
    asked = [question({ paid_amount: 100_000 })];
    renderToday();
    expect(screen.getByText('paid')).toBeInTheDocument();
    expect(screen.queryByText('part paid')).not.toBeInTheDocument();
  });

  it('offers tick boxes when there are several, never for a guest still in, and “tick all” takes only finished stays', async () => {
    asked = [question({ id: 'a' }), question({ id: 'b', question: 'STILL_IN' })];
    const { unmount } = renderToday();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    unmount();
    asked = [question({ id: 'a' }), question({ id: 'b' }), question({ id: 'c', question: 'MISSED_ARRIVAL' }), question({ id: 'd', question: 'STILL_IN' })];
    renderToday();
    expect(screen.getAllByRole('checkbox', { name: /^Tick Neo/ })).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'They all stayed' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /Tick all 2/ }));
    expect(screen.getByText('2 ticked')).toBeInTheDocument();
  });

  it('hides the tick boxes from someone who may not answer', () => {
    useAuthStore.setState({
      user: { id: 'u', name: 'X', email: 'x', role: 'x', permissions: ['cockpit.read', 'reservations.read'] } as never,
    });
    asked = [question({ id: 'a' }), question({ id: 'b' })];
    renderToday();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('answers the ticked ones together: shows what is owed and left out first, sends only the rest, and undoes them', async () => {
    asked = [question({ id: 'a', guest_name: 'Ann' }), question({ id: 'b', guest_name: 'Ben' }), question({ id: 'c', guest_name: 'Cat' })];
    preview = [
      { id: 'a', left_out: null, owed_amount: 30_000 },
      { id: 'b', left_out: null, owed_amount: 0 },
      { id: 'c', left_out: 'Someone else was in this unit.', owed_amount: 0 },
    ];
    answerMany.mockImplementation(async () => {
      asked = []; // answering the last ones empties the list; the Undo must survive that
      return preview.slice(0, 2);
    });
    undoMany.mockResolvedValue([{ id: 'a', left_out: null, owed_amount: 0 }, { id: 'b', left_out: 'Already used.', owed_amount: 0 }]);
    renderToday();
    await userEvent.click(screen.getByRole('checkbox', { name: /Tick all 3/ }));
    await userEvent.click(screen.getByRole('button', { name: 'They all stayed' }));
    const box = screen.getByRole('dialog');
    expect(within(box).getByText('owes BWP 300.00')).toBeInTheDocument();
    expect(within(box).getByText('Someone else was in this unit.')).toBeInTheDocument();
    expect(answerMany).not.toHaveBeenCalled();
    await userEvent.click(within(box).getByRole('button', { name: 'Yes, all 2 stayed' }));
    expect(answerMany).toHaveBeenCalledWith({ ids: ['a', 'b'], answer: 'STAYED' });
    await userEvent.click(await screen.findByRole('button', { name: 'Undo all 2' }));
    expect(undoMany).toHaveBeenCalledWith(['a', 'b']);
    expect(await screen.findByText('1 booking put back as before.')).toBeInTheDocument();
    expect(screen.getByText('Already used.')).toBeInTheDocument();
  });

  it('changes nothing when the person goes back, and keeps their ticks', async () => {
    asked = [question({ id: 'a' }), question({ id: 'b' })];
    preview = asked.map((r) => ({ id: r.id, left_out: null, owed_amount: 0 }));
    renderToday();
    await userEvent.click(screen.getByRole('checkbox', { name: /Tick all 2/ }));
    await userEvent.click(screen.getByRole('button', { name: 'None of them came' }));
    await userEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(answerMany).not.toHaveBeenCalled();
    expect(screen.getByText('2 ticked')).toBeInTheDocument();
  });

  it('reminds someone about the cash in their own hand only', () => {
    cash = { in_hand: [{ user_id: 'someone-else', amount: 99_900 }, { user_id: 'u', amount: 30_000 }] };
    renderToday();
    expect(screen.getByRole('link', { name: /You are holding BWP 300.00/ })).toHaveAttribute('href', '/cash');
    expect(screen.queryByText(/999/)).not.toBeInTheDocument();
  });
});
