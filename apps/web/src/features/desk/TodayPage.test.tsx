import { render, screen, within } from '@testing-library/react';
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
    <DeskPanelsContext.Provider value={panels}>
      <TodayPage />
    </DeskPanelsContext.Provider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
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
});
