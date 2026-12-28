import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';
import { useAuthStore } from '@/store/auth';

vi.mock('./hooks', () => ({
  useExpenses: () => ({ data: [], isLoading: false, isError: false, refetch: () => {} }),
  useApproveExpense: () => ({ mutate: vi.fn(), isPending: false }),
  useReconcileExpense: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { ExpensesPage } from './ExpensesPage';

const as = (permissions: string[]) => {
  useAuthStore.setState({ accessToken: 't', user: { id: 'u', name: 'X', email: 'x@x', role: 'r', permissions } as never });
  render(<MemoryRouter><ExpensesPage /></MemoryRouter>);
};

// "Expenses" and "Operating costs" sat side by side and nothing said which was which.
describe('Repair costs', () => {
  it('says what belongs here and points to Operating costs for the rest', () => {
    as(['expenses.read', 'opex.read']);
    expect(screen.getByRole('heading', { name: 'Repair costs' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Operating costs' })).toHaveAttribute('href', '/operating-expenses');
  });

  it('does not point someone at a screen they cannot open (operations)', () => {
    as(['expenses.read']);
    expect(screen.queryByRole('link', { name: 'Operating costs' })).not.toBeInTheDocument();
  });
});
