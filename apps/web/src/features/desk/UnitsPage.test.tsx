import { fireEvent, render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CockpitUnit, Room } from '@/types';
import { useAuthStore } from '@/store/auth';
import { ROLE_PERMISSIONS } from '@/test/rolePermissions';

// (2026-12) One list of units for every role. Whoever may read the live board sees guests on the
// tiles; maintenance and accounts may read units only, and the board must not be asked for them.

const { board, mutate, openUnit } = vi.hoisted(() => ({ board: vi.fn(), mutate: vi.fn(), openUnit: vi.fn() }));

const rooms = [
  { id: 'r1', code: 'B1', name: 'Village B1', type: 'DELUXE', capacity: 3, status: 'AVAILABLE', housekeeping_status: 'READY', ownership: 'LANDLORD', landlord_name: 'Kagiso', building_name: 'Block B' },
  { id: 'r2', code: 'B2', name: 'Village B2', type: 'STANDARD', capacity: 2, status: 'OCCUPIED', housekeeping_status: 'READY', ownership: 'LIFESTYLE', building_name: 'Block B' },
  { id: 'r3', code: 'B3', name: 'Village B3', type: 'STANDARD', capacity: 2, status: 'MAINTENANCE', housekeeping_status: 'CLEANING', ownership: 'LIFESTYLE', building_name: 'Block B' },
] as unknown as Room[];
const units = rooms.map((r) => ({
  ...r, room_id: r.id, guest_name: r.id === 'r2' ? 'Neo Molefe' : null, occupancy_id: null, reservation_id: null, check_out_date: null,
})) as unknown as CockpitUnit[];

vi.mock('@/features/cockpit/hooks', () => ({
  useCockpitBoard: (enabled = true) => {
    board(enabled);
    return { data: enabled ? { units } : undefined, isLoading: false, isError: false, refetch: () => {} };
  },
}));
vi.mock('@/features/rooms/hooks', () => ({
  useRooms: () => ({ data: rooms, isLoading: false, isError: false, refetch: () => {} }),
  useRoomStatusAction: () => ({ mutate, isPending: false }),
}));
vi.mock('@/features/rooms/RoomFormDrawer', () => ({
  RoomFormDrawer: ({ open, room }: { open: boolean; room?: Room | null }) =>
    open ? <p>{room ? `editing ${room.code}` : 'adding a unit'}</p> : null,
}));
vi.mock('@/features/maintenance/MaintenanceFormDrawer', () => ({ MaintenanceFormDrawer: () => null }));
vi.mock('@/features/housekeeping/hooks', () => ({ useTurn: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock('./panels', () => ({ useDeskPanels: () => ({ openUnit, openBooking: vi.fn(), newBooking: vi.fn() }) }));
vi.mock('@/lib/api/reservations', () => ({ listReservations: vi.fn() }));
vi.mock('@tanstack/react-query', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-query')>()),
  useQuery: () => ({ data: { data: [] }, isLoading: false }),
}));

import { UnitsPage } from './UnitsPage';
import { UnitPanel } from './UnitPanel';

const signIn = (role: string) =>
  useAuthStore.setState({
    accessToken: 't',
    user: { id: 'u', name: 'X', email: 'x@x', role, permissions: ROLE_PERMISSIONS[role]! } as never,
  });
const card = (roomId: string, onClose = () => {}) => render(<UnitPanel roomId={roomId} onClose={onClose} />);

const question = {
  response: { status: 409, data: { error: 'Unit Has Bookings', message: 'This unit still has 1 booking from today on.' } },
};

beforeEach(() => {
  board.mockReset();
  mutate.mockReset();
  openUnit.mockReset();
});

describe('UnitsPage', () => {
  it('shows who is in a unit, its type, size and landlord, and opens its card', () => {
    signIn('reception');
    render(<UnitsPage />);
    expect(screen.getByRole('heading', { name: 'All units' })).toBeInTheDocument();
    expect(screen.getByText('Neo Molefe')).toBeInTheDocument();
    expect(screen.getByText('Deluxe · sleeps 3 · Kagiso')).toBeInTheDocument();
    fireEvent.click(screen.getByText('B1'));
    expect(openUnit).toHaveBeenCalledWith('r1');
  });

  it.each(['maintenance', 'accounts'])('lists units for %s without asking for the live board', (role) => {
    signIn(role);
    render(<UnitsPage />);
    expect(board).not.toHaveBeenCalledWith(true);
    expect(screen.getByText('B1')).toBeInTheDocument();
    expect(screen.queryByText('Neo Molefe')).not.toBeInTheDocument();
    expect(screen.getAllByText('Guest staying').length).toBeGreaterThan(0);
  });

  it('offers "Add unit" only to someone who may add one', () => {
    signIn('reception');
    const { unmount } = render(<UnitsPage />);
    expect(screen.queryByRole('button', { name: 'Add unit' })).not.toBeInTheDocument();
    unmount();
    signIn('operations');
    render(<UnitsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Add unit' }));
    expect(screen.getByText('adding a unit')).toBeInTheDocument();
  });
});

describe('the unit card — closing, reopening and editing', () => {
  // (R7 N7-4 / R8 #1) Closing a unit with bookings ahead is a question that names the unit.
  it('asks the server’s question under the buttons, and "anyway" resends with the answer', () => {
    signIn('maintenance');
    mutate.mockImplementation((_vars, opts?: { onError?: (e: unknown) => void }) => opts?.onError?.(question));
    card('r1');
    fireEvent.click(screen.getByRole('button', { name: 'Take out of service' }));
    expect(mutate).toHaveBeenCalledWith({ id: 'r1', action: 'out-of-service' }, expect.anything());
    expect(screen.getByRole('alert')).toHaveTextContent('B1: This unit still has 1 booking from today on.');

    fireEvent.click(screen.getByRole('button', { name: 'Take it out of service anyway' }));
    expect(mutate).toHaveBeenLastCalledWith({ id: 'r1', action: 'out-of-service', confirm: true }, expect.anything());
  });

  it('lets the question be dismissed without changing anything', () => {
    signIn('operations');
    mutate.mockImplementation((_vars, opts?: { onError?: (e: unknown) => void }) => opts?.onError?.(question));
    card('r1');
    fireEvent.click(screen.getByRole('button', { name: 'Close for repairs' }));
    mutate.mockReset();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it open' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
  });

  // (R6 #13) Real, unwrapped buttons at least 40 px tall on a phone.
  it('keeps the actions tappable on a phone', () => {
    signIn('operations');
    card('r1');
    for (const name of ['Close for repairs', 'Take out of service', 'Edit details']) {
      const btn = screen.getByRole('button', { name });
      expect(btn.className).toMatch(/whitespace-nowrap/);
      expect(btn.className).toMatch(/min-h-10/);
    }
  });

  it('reopens a closed unit, and opens the edit form', () => {
    signIn('operations');
    card('r3');
    expect(screen.queryByRole('button', { name: 'Close for repairs' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reopen unit' }));
    expect(mutate).toHaveBeenCalledWith({ id: 'r3', action: 'restore' }, expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    expect(screen.getByText('editing B3')).toBeInTheDocument();
  });

  it.each(['reception', 'housekeeping', 'accounts'])('shows %s the details but no way to change them', (role) => {
    signIn(role);
    card('r1');
    expect(screen.getByText('Landlord — Kagiso')).toBeInTheDocument();
    for (const name of ['Edit details', 'Close for repairs', 'Take out of service', 'Reopen unit']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('offers a cleaner no step the server would refuse', () => {
    signIn('housekeeping');
    card('r3'); // being cleaned: the next step is an inspection
    expect(screen.queryByRole('button', { name: 'Mark inspected' })).not.toBeInTheDocument();
  });
});
