import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Room } from '@/types';
import { useAuthStore } from '@/store/auth';
import { ROLE_PERMISSIONS } from '@/test/rolePermissions';

// (2026-12) One Cleaning screen instead of a summary plus a "full queue": everything either of
// them could do must be reachable here, for each role that cleans, inspects or signs off.

const { mutate } = vi.hoisted(() => ({ mutate: vi.fn() }));

// Twelve units: 9 dirty (more than the old summary's eight), 1 cleaning, 1 inspected, 1 ready.
const rooms = [
  ...Array.from({ length: 9 }, (_, i) => ({ id: `d${i}`, code: `B${i + 1}`, name: `Unit B${i + 1}`, status: 'AVAILABLE', housekeeping_status: 'DIRTY' })),
  { id: 'c', code: 'D1', name: 'Unit D1', status: 'AVAILABLE', housekeeping_status: 'CLEANING' },
  { id: 'i', code: 'D2', name: 'Unit D2', status: 'OCCUPIED', housekeeping_status: 'INSPECTED' },
  { id: 'r', code: 'D3', name: 'Unit D3', status: 'AVAILABLE', housekeeping_status: 'READY' },
] as unknown as Room[];

vi.mock('@/features/rooms/hooks', () => ({
  useRooms: () => ({ data: rooms, isLoading: false, isError: false, refetch: () => {} }),
}));
vi.mock('./hooks', () => ({
  useTurn: () => ({ isPending: false, mutate, variables: undefined }),
  useTurnaround: () => ({ data: { days: 30, completed: 4, avg_minutes: 95 } }),
}));
vi.mock('./ChecklistDialog', () => ({
  ChecklistDialog: ({ room }: { room: Room | null }) => (room ? <p>checklist for {room.code}</p> : null),
  ManageChecklistDialog: ({ open }: { open: boolean }) => (open ? <p>edit the standard</p> : null),
}));

import { HousekeepingPage } from './HousekeepingPage';

const show = (role: string, at = '/housekeeping') => {
  useAuthStore.setState({
    accessToken: 't',
    user: { id: 'u', name: 'X', email: 'x@x', role, permissions: ROLE_PERMISSIONS[role]! } as never,
  });
  return render(<MemoryRouter initialEntries={[at]}><HousekeepingPage /></MemoryRouter>);
};

beforeEach(() => mutate.mockReset());

describe('HousekeepingPage', () => {
  it('is called what the menu calls it, and opens on everything still to do — not just the first eight', () => {
    show('operations');
    expect(screen.getByRole('heading', { name: 'Cleaning' })).toBeInTheDocument();
    expect(screen.getByText('11 of 12 units need attention')).toBeInTheDocument();
    expect(screen.getByText(/Avg turnaround 1h 35m/)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(11);
    expect(screen.queryByText('D3')).not.toBeInTheDocument();
  });

  it('shows every unit at the old full-queue address', () => {
    show('operations', '/housekeeping?show=all');
    expect(screen.getAllByRole('listitem')).toHaveLength(12);
  });

  it('narrows to one stage from its tile, and back again', () => {
    show('operations');
    fireEvent.click(screen.getByRole('button', { name: /^Ready/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByText('D3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Ready/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(11);
  });

  it('finds a unit by its code', () => {
    show('operations');
    fireEvent.change(screen.getByPlaceholderText('Search unit code or name'), { target: { value: 'd2' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('keeps the tablet board, the checklist and cash or extras', () => {
    show('operations');
    expect(screen.getByRole('link', { name: 'Tablet board' })).toHaveAttribute('href', '/housekeeping/board');
    expect(screen.getAllByRole('button', { name: /Cash or extras/ })).toHaveLength(11);
    fireEvent.click(screen.getByRole('button', { name: 'Checklist' }));
    expect(screen.getByText('checklist for D1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit checklist' }));
    expect(screen.getByText('edit the standard')).toBeInTheDocument();
  });

  it('lets a manager do each step', () => {
    show('operations');
    fireEvent.click(screen.getByRole('button', { name: 'Mark inspected' }));
    expect(mutate).toHaveBeenLastCalledWith({ roomId: 'c', action: 'inspect' });
    fireEvent.click(screen.getByRole('button', { name: 'Sign off' }));
    expect(mutate).toHaveBeenLastCalledWith({ roomId: 'i', action: 'ready' });
  });

  it('lets a cleaner start, and says who they are waiting for after that', () => {
    show('housekeeping');
    expect(screen.getAllByRole('button', { name: 'Start cleaning' })).toHaveLength(9);
    expect(screen.queryByRole('button', { name: 'Mark inspected' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign off' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit checklist' })).not.toBeInTheDocument();
    expect(screen.getByText('Awaiting inspection')).toBeInTheDocument();
  });
});
