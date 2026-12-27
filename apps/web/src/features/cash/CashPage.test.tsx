import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CashBoard } from '@/lib/api/cash';
import { useAuthStore } from '@/store/auth';

const receive = vi.fn();
const bank = vi.fn();
let board: CashBoard;
vi.mock('./hooks', () => ({
  useCashBoard: () => ({ data: board, isLoading: false, isError: false, refetch: vi.fn() }),
  useReceiveCash: () => ({ mutateAsync: receive, isPending: false }),
  useBankCash: () => ({ mutateAsync: bank, isPending: false }),
}));
import { CashPage } from './CashPage';

const holder = (user_id: string, name: string) => ({ user_id, name, amount: 30_000, payments: 2, since: '2026-12-01T08:00:00Z' });
const handover = (id: string, counted_amount: number) => ({
  id, from_name: 'Mpho', received_by_name: 'Accounts', expected_amount: counted_amount, counted_amount, difference_reason: null, received_at: '2026-12-01T08:00:00Z',
});
const signIn = (...permissions: string[]) =>
  useAuthStore.setState({ accessToken: 't', user: { id: 'me', name: 'Me', email: 'x', role: 'x', permissions } as never });

beforeEach(() => {
  vi.clearAllMocks();
  receive.mockResolvedValue({});
  bank.mockResolvedValue({});
  board = { in_hand: [holder('me', 'Me'), holder('mpho', 'Mpho')], to_bank: [], banked: [] };
});

describe('CashPage', () => {
  it('lets Accounts count someone else’s cash, never their own', () => {
    signIn('cash.take', 'cash.receive');
    render(<CashPage />);
    expect(screen.getAllByRole('button', { name: 'Count and receive' })).toHaveLength(1);
    expect(screen.getByText('Someone else has to count yours')).toBeInTheDocument();
  });

  it('needs a reason when the count is short, and sends thebe', async () => {
    signIn('cash.take', 'cash.receive');
    render(<CashPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Count and receive' }));
    await userEvent.type(screen.getByLabelText(/How much did you count/), '290');
    expect(screen.getByText('That is BWP 10.00 short.')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'I have this cash now' });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText('What happened?'), 'Bought milk');
    await userEvent.click(save);
    expect(receive).toHaveBeenCalledWith({
      input: { from_user_id: 'mpho', expected_amount: 30_000, counted_amount: 29_000, difference_reason: 'Bought milk' },
      key: expect.any(String),
    });
  });

  it('banks everything counted unless a line is left out', async () => {
    signIn('cash.take', 'cash.receive');
    board = { in_hand: [], to_bank: [handover('a', 10_000), handover('b', 20_000)], banked: [] };
    render(<CashPage />);
    await userEvent.click(screen.getAllByRole('checkbox')[0]!);
    await userEvent.type(screen.getByLabelText('Number on the deposit slip'), 'FNB-1');
    await userEvent.click(screen.getByRole('button', { name: 'Record BWP 200.00 banked' }));
    expect(bank).toHaveBeenCalledWith({ input: { handover_ids: ['b'], reference: 'FNB-1', deposited_on: expect.any(String) }, key: expect.any(String) });
  });

  it('shows a cleaner only what they hold', () => {
    signIn('cash.take');
    board = { in_hand: [holder('me', 'Me')], to_bank: [], banked: [] };
    render(<CashPage />);
    expect(screen.queryByText(/waiting for the bank/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Count and receive' })).not.toBeInTheDocument();
  });
});
