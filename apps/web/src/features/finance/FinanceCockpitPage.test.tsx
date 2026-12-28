import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';

// Mock the data hook so the page renders a deterministic receivables snapshot
// (data inlined in the factory to avoid vi.mock hoisting issues).
vi.mock('./hooks', () => ({
  useReceivables: () => ({
    data: {
      as_of: '2026-07-07T09:00:00.000Z',
      summary: { total_receivable: 35_000_000, open_invoices: 3, oldest_days: 100, refunds_payable: 2_000_000, overdue_amount: 20_000_000, overdue_count: 1 },
      aging: [
        { bucket: '0-30', amount: 10_000_000, count: 1 },
        { bucket: '31-60', amount: 5_000_000, count: 1 },
        { bucket: '61-90', amount: 0, count: 0 },
        { bucket: '90+', amount: 20_000_000, count: 1 },
      ],
      by_property: [
        { property_id: 'pB', property_name: 'Riverside', amount: 20_000_000, count: 1 },
        { property_id: 'pA', property_name: 'Village', amount: 15_000_000, count: 2 },
      ],
      invoices: [
        { id: 'i1', number: 'INV-900', kind: 'BALANCE', status: 'ISSUED', total_amount: 20_000_000, currency: 'BWP', bill_to_name: 'Neo Guest', property_id: 'pB', property_name: 'Riverside', created_at: '2026-03-29T00:00:00.000Z', days_outstanding: 100, due_date: '2026-04-05', days_overdue: 94 },
        { id: 'i2', number: 'INV-910', kind: 'BALANCE', status: 'ISSUED', total_amount: 10_000_000, currency: 'BWP', bill_to_name: 'Acme Accounts', property_id: 'pA', property_name: 'Village', created_at: '2026-06-27T00:00:00.000Z', days_outstanding: 10, due_date: '2026-07-14', days_overdue: 0 },
      ],
    },
    isLoading: false, isError: false, refetch: () => {},
  }),
  useHeldOnCancelled: () => ({ data: { as_of: '', total_held: 0, count: 0, rows: [], note: '' }, isLoading: false, isError: false }),
}));

import { FinanceCockpitPage } from './FinanceCockpitPage';

describe('FinanceCockpitPage', () => {
  it('renders the receivables summary, ageing and tables', () => {
    render(<MemoryRouter><FinanceCockpitPage /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Money overview' })).toBeInTheDocument();
    expect(screen.getByText('Total outstanding')).toBeInTheDocument();
    expect(screen.getByText('Refunds payable')).toBeInTheDocument();
    expect(screen.getByText('Ageing')).toBeInTheDocument();
    expect(screen.getByText('By property')).toBeInTheDocument();
    expect(screen.getByText('Riverside')).toBeInTheDocument();
    // P350k total appears as a KPI (compact form).
    expect(screen.getAllByText('P350k').length).toBeGreaterThanOrEqual(1);
    expect(document.querySelector('svg[role="img"]')).toBeTruthy();
  });

  // Overdue is its own question, answered from the due date — not from age.
  it('surfaces what is overdue', () => {
    render(<MemoryRouter><FinanceCockpitPage /></MemoryRouter>);
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.getByText('1 past their due date')).toBeInTheDocument();
  });

  // The unpaid invoices used to be listed here as well as under Invoices. One list now, so this
  // screen sends you to it with the right filter already on.
  it('links to the unpaid list instead of repeating it', () => {
    render(<MemoryRouter><FinanceCockpitPage /></MemoryRouter>);
    expect(screen.queryByText('INV-900')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See unpaid (3)' })).toHaveAttribute('href', '/invoices?show=unpaid');
    expect(screen.getByRole('link', { name: 'See overdue (1)' })).toHaveAttribute('href', '/invoices?show=overdue');
  });
});
