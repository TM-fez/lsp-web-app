import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useAuthStore } from '@/store/auth';
import { ROLE_PERMISSIONS } from '@/test/rolePermissions';
import { DeskPanelsContext, type DeskPanels } from './panels';

const list = vi.fn();
vi.mock('./hooks', () => ({ useLiveBookings: (p: unknown) => list(p) }));

import { BookingsPage } from './BookingsPage';

const panels: DeskPanels = { openBooking: vi.fn(), openGuest: vi.fn(), openUnit: vi.fn(), newBooking: vi.fn() };
const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <DeskPanelsContext.Provider value={panels}>
        <Where />
        <Routes>
          <Route path="/bookings" element={<BookingsPage />} />
          <Route path="/bookings/:id" element={<BookingsPage />} />
        </Routes>
      </DeskPanelsContext.Provider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ accessToken: 't', user: { id: 'u', name: 'K', email: 'k@x', role: 'admin', permissions: ROLE_PERMISSIONS.admin } as never });
  const row = {
    id: 'r1', contact_id: 'c1', guest_name: 'Neo Kgosi', room_code: 'B2', room_name: 'B2',
    check_in_date: '2026-12-02', check_out_date: '2026-12-04', status: 'PENDING', source: 'WALK_IN',
  };
  list.mockReturnValue({ data: { data: [row], total: 250, limit: 100 }, isLoading: false, isError: false });
});

describe('Bookings', () => {
  // Notifications link to a booking; the link used to fall through to the home page.
  it('opens the booking a notification points at, once', async () => {
    open('/bookings/abc');
    await waitFor(() => expect(panels.openBooking).toHaveBeenCalledWith('abc'));
    expect(panels.openBooking).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/bookings$/);
  });

  it('filters by where a booking came from, and pages past the first 100', async () => {
    open('/bookings');
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    await userEvent.selectOptions(screen.getByLabelText('Where the booking came from'), 'WEBSITE');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'WEBSITE', page: 1 })));
  });

  it('has a Past stays list, and keeps finished bookings out of the live ones', async () => {
    open('/bookings');
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'PENDING', stage: 'current' }));
    await userEvent.click(screen.getByRole('button', { name: 'Past stays' }));
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ stage: 'past' }));
    expect(list.mock.lastCall![0].status).toBeUndefined();
  });
});
