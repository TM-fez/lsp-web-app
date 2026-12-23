import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CheckoutPreview } from '@/lib/api/frontdesk';

const preview = vi.fn();
const checkOut = vi.fn();
vi.mock('./hooks', () => ({
  useCheckOut: () => ({ mutateAsync: checkOut, isPending: false }),
  useCheckOutPreview: () => ({ mutateAsync: preview, isPending: false }),
}));

import { CheckOutButton } from './CheckOutButton';

const facts = (over: Partial<CheckoutPreview> = {}): CheckoutPreview => ({
  due_day: '2026-12-22', checkout_day: '2026-12-22', nights_over: 0, nights_unused: 0, currency: 'BWP',
  outstanding: 0, extra_amount: null, outstanding_with_extra: null, extra_problem: null, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  checkOut.mockResolvedValue(undefined);
});

async function press(p: CheckoutPreview, onTakePayment?: () => void) {
  preview.mockResolvedValue(p);
  render(<CheckOutButton occupancyId="o1" guestName="Neo Kgosi" onTakePayment={onTakePayment} />);
  await userEvent.click(screen.getByRole('button', { name: 'Check out' }));
}

// (Review 2026-12) One tap used to check out a guest who owed P3,420 and had overstayed, silently.
describe('CheckOutButton', () => {
  it('checks out in one tap when nothing is outstanding', async () => {
    await press(facts());
    expect(checkOut).toHaveBeenCalledWith({ occupancyId: 'o1' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks before letting a guest leave owing money', async () => {
    const pay = vi.fn();
    await press(facts({ outstanding: 342_000 }), pay);
    expect(checkOut).not.toHaveBeenCalled();
    expect(screen.getByText(/3,420\.00/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /pay later/ }));
    expect(checkOut).toHaveBeenCalledWith({ occupancyId: 'o1', answers: { confirm_unpaid: true } });
  });

  it('sends staff to the booking to take the payment', async () => {
    const pay = vi.fn();
    await press(facts({ outstanding: 100 }), pay);
    await userEvent.click(screen.getByRole('button', { name: /take payment/ }));
    expect(pay).toHaveBeenCalled();
    expect(checkOut).not.toHaveBeenCalled();
  });

  it('charges extra nights by default, and lets staff waive them', async () => {
    await press(facts({ nights_over: 1, extra_amount: 50_000, outstanding_with_extra: 50_000 }));
    expect(screen.getByText(/500\.00.*|Charge for the extra night/, { selector: 'label' })).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Don’t charge'));
    await userEvent.click(screen.getByRole('button', { name: 'Check out' }));
    expect(checkOut).toHaveBeenCalledWith({ occupancyId: 'o1', answers: { extra_nights: 'WAIVE' } });
  });

  it('says why extra nights can’t be charged', async () => {
    await press(facts({ nights_over: 2, extra_problem: 'another booking is in the way.' }));
    expect(screen.getByText(/another booking is in the way/)).toBeInTheDocument();
    expect(screen.getByLabelText('Don’t charge')).toBeChecked();
  });
});
