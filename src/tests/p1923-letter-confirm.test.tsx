/**
 * @file p1923-letter-confirm.test.tsx
 * @description P1923: the page an emailed letter link opens sends that email's token with the save. The server decides;
 * here `server` answers the way confirm-letter-response does (its own tests: supabase/functions/confirm-letter-response).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const h = vi.hoisted(() => ({
  signedInAs: null as string | null,
  listeners: new Set<() => void>(),
  /** The stored reply: whose it is, and the token that went out with it (null: stored before the change). */
  row: null as null | { owner: string; token: string | null },
  linkOpened: false,
  tokenOwner: 'reader' as string | null, // null: the token was used or is too old
  completedFor: null as string | null,
  saves: [] as (string | null)[],
  confirm: vi.fn(),
  verifyOtp: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => h.navigate }));
vi.mock('@/auth', async () => {
  const { useSyncExternalStore, useMemo } = await import('react');
  return {
    useAuth: () => {
      const id = useSyncExternalStore((l) => { h.listeners.add(l); return () => h.listeners.delete(l); }, () => h.signedInAs);
      const session = useMemo(() => (id ? { user: { id } } : null), [id]);
      return { session, sessionChecked: true };
    },
  };
});
vi.mock('@/lib/supabase', () => {
  const eqs: Record<string, string> = {};
  const query = {
    select: () => query,
    eq: (column: string, value: string) => { eqs[column] = value; return query; },
    maybeSingle: async () => ({ data: h.completedFor && eqs.receiver_profile_id === h.completedFor ? { id: 'd1' } : null }),
  };
  return { supabase: { auth: { verifyOtp: h.verifyOtp }, from: () => query } };
});
vi.mock('@/app/data/letters-service', () => ({
  confirmLetterResponse: h.confirm,
  getLetterForPublicReading: async () => ({ letter: { sender_display_name: 'Sam' } }),
}));

import { LetterResponseConfirmPage } from '@/app/pages/letter-response-confirm-page';

const LETTER = 'L1';
const DRAFT = `letter-response-draft-${LETTER}`;

function open(query = '') {
  window.history.replaceState(null, '', `/letter/${LETTER}/confirm${query}`);
  return render(
    <MemoryRouter initialEntries={[`/letter/${LETTER}/confirm`]}>
      <Routes><Route path="/letter/:letterId/confirm" element={<LetterResponseConfirmPage />} /></Routes>
    </MemoryRouter>,
  );
}
const went = () => waitFor(() => expect(h.navigate).toHaveBeenCalled());
const saved = (view: ReturnType<typeof open>) => view.findByText('Your responses have been shared with Sam.');

describe('P1923: saving a stored letter reply', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    Object.assign(h, { signedInAs: null, row: { owner: 'reader', token: 'emailed' }, linkOpened: false, tokenOwner: 'reader', completedFor: null, saves: [] });
    h.confirm.mockImplementation(async (_letter: string, token: string | null) => {
      const mine = h.row?.owner === h.signedInAs;
      if (!mine || !(h.row!.token ? token === h.row!.token : h.linkOpened)) return { error: 'expired' };
      h.saves.push(h.signedInAs);
      return { ok: true };
    });
    h.verifyOtp.mockImplementation(async () => {
      if (!h.tokenOwner) return { data: { user: null }, error: { message: 'expired' } };
      h.signedInAs = h.tokenOwner;
      h.tokenOwner = null;
      h.linkOpened = true;
      h.listeners.forEach((l) => l());
      return { data: { user: { id: h.signedInAs } }, error: null };
    });
  });

  it('a signed-in visit without the email saves nothing and opens the letter', async () => {
    h.signedInAs = 'reader';
    open();
    await went();
    expect(h.saves).toEqual([]);
    expect(h.verifyOtp).not.toHaveBeenCalled();
    expect(h.navigate).toHaveBeenCalledWith(`/letter/${LETTER}`, { replace: true });
  });

  it('a reader with their own unsent answers still goes on to save them, whatever else is stored', async () => {
    h.signedInAs = 'reader';
    sessionStorage.setItem(DRAFT, '{}');
    open();
    await went();
    expect(h.navigate.mock.calls.at(-1)![0]).toMatch(/^\/signup\?source=letter-response&letterId=L1/);
    expect(h.saves).toEqual([]);
    expect(sessionStorage.getItem(DRAFT)).toBe('{}');
  });

  it('the emailed link saves it, signed out', async () => {
    await saved(open('?token_hash=emailed'));
    expect(h.saves).toEqual(['reader']);
    expect(window.location.search).toBe('');
    expect(sessionStorage.length).toBe(0);
  });

  it('the emailed link saves it, signed in, without using the link up', async () => {
    h.signedInAs = 'reader';
    await saved(open('?token_hash=emailed'));
    expect(h.saves).toEqual(['reader']);
    expect(h.verifyOtp).not.toHaveBeenCalled();
  });

  it.each([null, 'someone-else'])('the emailed link saves it as its owner when someone else is signed in (already answered: %s)', async (completedFor) => {
    Object.assign(h, { signedInAs: 'someone-else', completedFor });
    await saved(open('?token_hash=emailed'));
    expect(h.saves).toEqual(['reader']);
  });

  it('unsent answers of the reader who was signed in are not offered as those of the link\'s owner', async () => {
    Object.assign(h, { signedInAs: 'someone-else', row: null });
    sessionStorage.setItem(DRAFT, '{}');
    open('?token_hash=emailed');
    await went();
    expect(h.signedInAs).toBe('reader');
    expect(h.navigate.mock.calls).toEqual([[`/letter/${LETTER}`, { replace: true }]]);
    expect(sessionStorage.getItem(DRAFT)).toBeNull(); // nor on a later visit in this tab
  });

  it('a saved reply is shown as saved with browser storage off', async () => {
    const off = [vi.spyOn(Storage.prototype, 'setItem'), vi.spyOn(Storage.prototype, 'removeItem')];
    off.forEach((spy) => spy.mockImplementation(() => { throw new Error('off'); }));
    try {
      await saved(open('?token_hash=emailed'));
    } finally {
      off.forEach((spy) => spy.mockRestore());
    }
  });

  it('a reload before the save still saves it', async () => {
    h.confirm.mockImplementationOnce(() => new Promise(() => {}));
    const first = open('?token_hash=emailed');
    await waitFor(() => expect(h.confirm).toHaveBeenCalledTimes(1));
    first.unmount();
    await saved(open());
    expect(h.saves).toEqual(['reader']);
  });

  it.each([['signed out', null], ['signed in', 'reader']])('a link mailed before the change still saves it, %s', async (_who, signedInAs) => {
    h.signedInAs = signedInAs;
    h.row = { owner: 'reader', token: null };
    await saved(open('?token_hash=older'));
    expect(h.saves).toEqual(['reader']);
  });

  it('a used link opens the results and does not touch the session', async () => {
    Object.assign(h, { signedInAs: 'reader', row: null, completedFor: 'reader', tokenOwner: null });
    open('?token_hash=emailed');
    await went();
    expect(h.navigate).toHaveBeenCalledWith(`/letter/${LETTER}`, { replace: true, state: { skipToComplete: true } });
    expect(h.signedInAs).toBe('reader');
  });

  it('a link that is too old leaves the reader signed in and opens the letter', async () => {
    Object.assign(h, { signedInAs: 'reader', row: null, tokenOwner: null });
    open('?token_hash=emailed');
    await went();
    expect(h.signedInAs).toBe('reader');
    expect(h.navigate).toHaveBeenCalledWith(`/letter/${LETTER}`, { replace: true });
  });
});
