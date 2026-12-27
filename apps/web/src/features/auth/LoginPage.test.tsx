import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { login } from '@/lib/api/auth';
import { useAuthStore } from '@/store/auth';
import { LoginPage } from './LoginPage';

// Keep the network out of the render smoke test.
vi.mock('@/lib/api/auth', () => ({ login: vi.fn(), logout: vi.fn() }));

describe('LoginPage', () => {
  it('renders the sign-in form with prefilled dev credentials', () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('admin@lsp.local');
    expect(screen.getByLabelText('Password')).toHaveValue('Admin@123!');
  });

  // (091) The password alone gets no session once two-step login is on.
  it('asks for the phone’s code after the password, and signs in with it', async () => {
    useAuthStore.setState({ accessToken: null, user: null });
    vi.mocked(login)
      .mockResolvedValueOnce({ two_step_required: true })
      .mockRejectedValueOnce({ response: { status: 401 } })
      .mockResolvedValueOnce({ accessToken: 't', user: { id: 'u', permissions: [] } as never });
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );
    const go = screen.getByRole('button', { name: /sign in/i });
    await userEvent.click(go);
    const box = await screen.findByLabelText('Code from your phone');
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(go).toBeDisabled();
    await userEvent.type(box, '111111');
    await userEvent.click(go);
    expect(await screen.findByText(/That code didn’t work/)).toBeInTheDocument();
    await userEvent.clear(box);
    await userEvent.type(box, '123456');
    await userEvent.click(go);
    expect(login).toHaveBeenLastCalledWith('admin@lsp.local', 'Admin@123!', '123456');
    expect(useAuthStore.getState().accessToken).toBe('t');
  });
});
