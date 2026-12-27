import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { todayISO } from '@/lib/utils/date';

// A new booking asks in the order the phone call goes: nights → free units with a price → guest.
// Started from an empty calendar square or a guest's card, that part is already filled in.

vi.mock('@/store/auth', () => ({
  useAuthStore: (sel: (s: { hasPerm: (p: string) => boolean }) => unknown) => sel({ hasPerm: () => true }),
}));
vi.mock('./GuestPicker', () => ({
  GuestPicker: ({ value }: { value: { name: string } | null }) => <div data-testid="guest-picker">{value?.name}</div>,
}));
vi.mock('@/features/guests/GuestFormDrawer', () => ({ GuestFormDrawer: () => null }));
const create = vi.fn();
const freeUnits = vi.fn();
vi.mock('./hooks', () => ({
  useCreateReservation: () => ({ mutateAsync: create, isPending: false }),
  useFreeUnits: (params: unknown, enabled: boolean) => freeUnits(params, enabled),
}));

import { DeskPanelsContext } from '@/features/desk/panels';
import { ReservationFormDrawer } from './ReservationFormDrawer';

const unit = (id: string, code: string, total: number | null) => ({
  id, code, name: code, type: 'STANDARD', capacity: 2, building_name: 'B', housekeeping_status: 'READY', total_amount: total,
});
const openBooking = vi.fn();
const onOpenChange = vi.fn();

function open(initial?: Record<string, unknown>) {
  render(
    <MemoryRouter>
      <DeskPanelsContext.Provider value={{ openBooking, openGuest: vi.fn(), openUnit: vi.fn(), newBooking: vi.fn() }}>
        <ReservationFormDrawer open onOpenChange={onOpenChange} reservation={null} rooms={[]} initial={initial} />
      </DeskPanelsContext.Provider>
    </MemoryRouter>
  );
}
const book = () => screen.getByRole('button', { name: 'Book it' });

beforeEach(() => {
  vi.clearAllMocks();
  create.mockResolvedValue({ id: 'new-1' });
  freeUnits.mockImplementation((_p, enabled) => ({
    data: enabled ? { nights: 1, currency: 'BWP', units: [unit('room-1', 'B1', 50_000), unit('room-2', 'B2', 75_000)] } : undefined,
    isError: false,
    refetch: vi.fn(),
  }));
});

describe('new booking', () => {
  it('starts on tonight, and shows each free unit with its price', () => {
    open();
    expect(screen.getByLabelText('Arriving')).toHaveValue(todayISO());
    expect(screen.getByLabelText('Leaving')).toHaveValue(todayISO(1));
    expect(screen.getByRole('radio', { name: /B1.*500\.00/ })).toBeInTheDocument();
    expect(book()).toBeDisabled(); // no unit, no guest yet
  });

  it('fills in the unit and the night that was tapped on the board', () => {
    open({ room_id: 'room-2', check_in_date: '2036-10-07', check_out_date: '2036-10-08' });
    expect(freeUnits).toHaveBeenLastCalledWith({ check_in_date: '2036-10-07', check_out_date: '2036-10-08' }, true);
    expect(screen.getByRole('radio', { name: /B2/ })).toBeChecked();
  });

  it('books, then opens the booking so the payment can be taken next', async () => {
    open({ guest: { id: 'g1', name: 'Neo' } });
    await userEvent.click(screen.getByRole('radio', { name: /B1/ }));
    await userEvent.click(book());
    await waitFor(() => expect(openBooking).toHaveBeenCalledWith('new-1'));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ contact_id: 'g1', room_id: 'room-1', check_in_date: todayISO() }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('says so when the tapped unit isn’t free, and won’t book it', () => {
    open({ room_id: 'room-9', guest: { id: 'g1', name: 'Neo' } });
    expect(screen.getByText(/isn’t free for these nights/)).toBeInTheDocument();
    expect(book()).toBeDisabled();
  });

  it('says "no price set" rather than showing a free stay', () => {
    freeUnits.mockReturnValue({ data: { nights: 1, currency: 'BWP', units: [unit('room-1', 'B1', null)] }, isError: false });
    open();
    expect(screen.getByText('no price set')).toBeInTheDocument();
  });
});
