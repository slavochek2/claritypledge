/** P1912: Settings can end every session; it logs this device out only once the server confirms the others are ended. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ others: vi.fn(), signOut: vi.fn(), error: vi.fn() }));
vi.mock('@/app/data/sign-out', () => ({ endOtherSessions: h.others }));
vi.mock('@/auth', () => ({ useAuth: () => ({ signOut: h.signOut }) }));
vi.mock('sonner', () => ({ toast: { error: h.error } }));
import { askBeforeSignOut } from '@/app/data/before-sign-out';
import { authStorageKey } from '@/auth/stored-session';
import { LogOutEverywhere } from '@/app/components/settings/log-out-everywhere';

const press = () => {
  render(<MemoryRouter><LogOutEverywhere userId="u1" /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Log out everywhere' }));
};
beforeEach(() => { localStorage.setItem(authStorageKey()!, '{"access_token":"x"}'); h.others.mockReset(); h.signOut.mockReset().mockResolvedValue(undefined); h.error.mockReset(); });

describe('P1912 Log out everywhere', () => {
  it('ends the other sessions, then this one', async () => {
    h.others.mockResolvedValue(true);
    press();
    await waitFor(() => expect(h.signOut).toHaveBeenCalledTimes(1));
    expect(h.signOut).toHaveBeenCalledWith({ agreed: true });
    expect(h.others.mock.invocationCallOrder[0]!).toBeLessThan(h.signOut.mock.invocationCallOrder[0]!);
    expect(h.error).not.toHaveBeenCalled();
  });
  it('a person who keeps an unsent recording is logged out nowhere', async () => {
    const asked = vi.fn().mockResolvedValue(false);
    const off = askBeforeSignOut(asked);
    press();
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Log out everywhere' })).toBeEnabled());
    expect(h.others).not.toHaveBeenCalled();
    expect(h.signOut).not.toHaveBeenCalled();
    off();
  });
  it('says this device is logged out, and the others maybe not, when the server had already ended this session', async () => {
    h.others.mockImplementation(async () => { localStorage.removeItem(authStorageKey()!); return false; });
    press();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Log out everywhere' })).toBeEnabled());
    expect(h.error).toHaveBeenCalledTimes(1);
    expect(h.error.mock.calls[0]![1]).toEqual({ duration: 10_000 });
    expect(h.error.mock.calls[0]![0]).toMatch(/logged out here.*other devices/);
  });
  it('says so when this device could not be logged out', async () => {
    h.others.mockResolvedValue(true);
    h.signOut.mockRejectedValue(new Error('storage'));
    press();
    await waitFor(() => expect(h.error).toHaveBeenCalledTimes(1));
    expect(h.error.mock.calls[0]![1]).toEqual({ duration: 10_000 });
    expect(h.error.mock.calls[0]![0]).toMatch(/still logged in here/);
  });
  it('unconfirmed: says so, keeps this device signed in, and can be pressed again', async () => {
    h.others.mockResolvedValue(false);
    press();
    await waitFor(() => expect(h.error).toHaveBeenCalledTimes(1));
    expect(h.error.mock.calls[0]![1]).toEqual({ duration: 10_000 });
    expect(h.error.mock.calls[0]![0]).toMatch(/still logged in here/);
    expect(h.signOut).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Log out everywhere' })).toBeEnabled();
  });
});
