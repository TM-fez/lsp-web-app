import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StayBill } from '@/lib/api/stays';
import { todayISO } from '@/lib/utils/date';
import { useAuthStore } from '@/store/auth';
import { ROLE_PERMISSIONS } from '@/test/rolePermissions';

const { m, mutation } = vi.hoisted(() => {
  const mutation = () => ({ mutateAsync: vi.fn().mockResolvedValue({}), mutate: vi.fn(), isPending: false });
  return { mutation, m: {} as Record<string, ReturnType<typeof mutation>> };
});
let bill: StayBill;

vi.mock('@/features/stays/hooks', async () => ({
  ...(await import('@/test/staysHooks')).idleStaysHooks,
  useStayBill: () => ({ data: bill, isError: false, refetch: vi.fn() }),
  useAddCharge: () => m.charge,
  useSetStayPrice: () => m.price,
  useWriteOff: () => m.off,
  useWaiveCharge: () => m.waive,
  useRecordStay: () => m.stayed,
  useUndoClosed: () => m.undo,
}));
vi.mock('./GuestPicker', () => ({ GuestPicker: () => null }));
vi.mock('@/features/cockpit/hooks', () => ({ useCheckIn: () => mutation() }));
vi.mock('@/features/cash/hooks', () => ({ useTakeCash: () => mutation() }));
vi.mock('./hooks', () => ({
  useUpdateReservation: mutation, useCancelReservation: mutation, useRemoveReservation: mutation, useSetDiscount: mutation,
  useApproveDiscount: mutation, useRemoveDiscount: mutation, useClaimOtaBooking: mutation, useMarkPaid: mutation,
  useMarkNoShow: mutation, useConfirmReservation: mutation,
  useReservationPricing: () => ({ data: undefined }),
  useFolio: () => ({
    isLoading: false, isError: false, refetch: vi.fn(),
    data: { total_amount: 150_000, paid_amount: 0, outstanding_amount: 150_000, credit_amount: 0, payment_state: 'UNPAID', total_source: 'FOLIO', invoices: [] },
  }),
}));

import { BookingDrawer, type BookingSection } from './BookingDrawer';

const base = {
  id: 'r1', contact_id: 'c1', room_id: 'rm1', check_in_date: todayISO(-5), check_out_date: todayISO(-2), status: 'CONFIRMED',
  source: 'DIRECT', guest_name: 'Neo Kgosi', room_code: 'B2',
};
const onOpenChange = vi.fn();
function open(role: string, over: object = {}, section?: BookingSection) {
  useAuthStore.setState({ accessToken: 't', user: { id: 'u', name: 'X', email: 'x', role, permissions: ROLE_PERMISSIONS[role] } as never });
  render(<BookingDrawer open onOpenChange={onOpenChange} reservation={{ ...base, ...over } as never} rooms={[]} canUpdate canCancel section={section} />);
}
const button = (name: string | RegExp) => screen.queryByRole('button', { name });

beforeEach(() => {
  onOpenChange.mockClear();
  for (const k of ['charge', 'price', 'off', 'waive', 'stayed', 'undo']) m[k] = mutation();
  bill = { charges: [], adjustments: [], written_off: 0, schedule: [], due_now: 0, undo: null };
});

describe('a booking — past stays, extras and money decisions', () => {
  it('records that they stayed, with the days they really stayed', async () => {
    open('reception', {}, 'stayed');
    await userEvent.click(button('Yes, they stayed')!);
    expect(m.stayed!.mutate).toHaveBeenCalledWith(
      { id: 'r1', input: { check_in_date: todayISO(-5), check_out_date: todayISO(-2) } },
      expect.anything(),
    );
  });

  it('does not offer it before the arrival day has passed', () => {
    open('reception', { check_in_date: todayISO(), check_out_date: todayISO(2) });
    expect(button('They stayed')).toBeNull();
    expect(button('Guest didn’t arrive')).toBeNull();
  });

  it('offers undo only when the server says it is still allowed', async () => {
    bill.undo = { until: todayISO(-1), allowed: false };
    open('reception', { status: 'NO_SHOW', closed_how: 'NIGHT_CHECK' });
    expect(button('Undo — put it back')).toBeNull();
    bill.undo = { until: todayISO(3), allowed: true };
    open('reception', { status: 'NO_SHOW', closed_how: 'NIGHT_CHECK' });
    await userEvent.click(button('Undo — put it back')!);
    await userEvent.click(button('Yes, put it back')!);
    expect(m.undo!.mutate).toHaveBeenCalledWith('r1', expect.anything());
  });

  it('adds an extra in thebe, and insists on words for damage', async () => {
    open('reception', { status: 'CHECKED_IN' });
    await userEvent.click(button('Add an extra')!);
    await userEvent.selectOptions(screen.getByLabelText('What is it for?'), 'DAMAGE');
    await userEvent.type(screen.getByLabelText(/How much/), '150.50');
    const add = button(/Add BWP 150.50 to the bill/)!;
    expect(add).toBeDisabled();
    await userEvent.type(screen.getByLabelText('What happened?'), 'Lamp');
    await userEvent.click(add);
    expect(m.charge!.mutateAsync).toHaveBeenCalledWith({ id: 'r1', input: { kind: 'DAMAGE', amount: 15_050, description: 'Lamp' }, key: expect.any(String) });
  });

  it('keeps setting a price for managers and writing off for the admin', () => {
    open('reception', { status: 'CHECKED_IN' });
    expect(button('Set the price yourself')).toBeNull();
    expect(button('Write off what’s owed')).toBeNull();
    open('operations', { status: 'CHECKED_IN' });
    expect(button('Set the price yourself')).not.toBeNull();
    expect(button('Write off what’s owed')).toBeNull();
    open('admin', { status: 'CHECKED_IN' });
    expect(button('Write off what’s owed')).not.toBeNull();
  });

  it('refuses to write off more than is owed, and needs a reason', async () => {
    open('admin', { status: 'CHECKED_OUT' });
    await userEvent.click(button('Write off what’s owed')!);
    const amount = screen.getByLabelText('How much are you giving up on?');
    await userEvent.type(amount, '1500.01');
    expect(screen.getByText('That is more than the guest owes.')).toBeInTheDocument();
    await userEvent.clear(amount);
    await userEvent.type(amount, '1500');
    expect(button(/Write off BWP 1,500.00/)).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Why?'), 'Left the country');
    await userEvent.click(button(/Write off BWP 1,500.00/)!);
    expect(m.off!.mutateAsync).toHaveBeenCalledWith({ id: 'r1', amount: 150_000, reason: 'Left the country', key: expect.any(String) });
  });

  it('shows the extras, and takes one off with a reason', async () => {
    bill.charges = [{
      id: 'x1', kind: 'LAUNDRY', description: null, amount: 5_000, created_at: '2026-12-01T08:00:00Z', created_by_name: 'Kago',
      waived_at: null, waived_by_name: null, waive_reason: null,
    }];
    open('operations', { status: 'CHECKED_IN' });
    await userEvent.click(button('Take off')!);
    await userEvent.type(screen.getByLabelText('Why take it off?'), 'Our mistake');
    await userEvent.click(button('Take off')!);
    expect(m.waive!.mutate).toHaveBeenCalledWith({ chargeId: 'x1', reason: 'Our mistake' });
  });

  it('shows a long stay’s months and what is due now', () => {
    bill.schedule = [{ due_on: todayISO(-5), nights: 12, amount: 60_000 }, { due_on: todayISO(20), nights: 30, amount: 90_000 }];
    bill.due_now = 60_000;
    open('reception', { status: 'CHECKED_IN', check_out_date: todayISO(50) });
    expect(screen.getByText(/BWP 600.00 is due now/)).toBeInTheDocument();
  });
});
