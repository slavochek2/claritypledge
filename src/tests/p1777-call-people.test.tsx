/** P1777: call people list. Hook (dedupe, order, one read per opening) and panel (links, mic, Escape). */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, renderHook, waitFor, cleanup } from '@testing-library/react';
import type { CallTile } from '@/lib/calls/use-call';

const getChatAuthors = vi.fn();
vi.mock('@/app/data/chat-ui-helpers', () => ({ getChatAuthors: (...a: unknown[]) => getChatAuthors(...a) }));

import { useCallPeople, filterPeople, type CallPerson } from '@/app/components/calls/use-call-people';
import { CallPeoplePanel } from '@/app/components/calls/CallPeoplePanel';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { CallContext, type CallContextValue } from '@/app/contexts/call-context';

const tile = (identity: string, name: string, over: Partial<CallTile> = {}): CallTile =>
  ({ identity, name, isLocal: false, micMuted: false, ...over }) as CallTile;
const author = (id: string, slug: string | null) => ({ id, name: id, slug, avatarUrl: null, avatarColor: null, hasPledged: false });

beforeEach(() => {
  getChatAuthors.mockReset();
  getChatAuthors.mockImplementation(async (ids: string[]) => ids.map((i) => author(i, `s-${i}`)));
});
afterEach(cleanup);

describe('useCallPeople', () => {
  it('dedupes (local wins) and orders You first then by name', async () => {
    const tiles = [tile('b', 'Zed'), tile('a', 'Amy'), tile('me', 'Me', { isLocal: true }), tile('b', 'Zed again', { isLocal: false }), tile('me', 'Me', { isLocal: false })];
    const { result } = renderHook(() => useCallPeople(tiles, false));
    expect(result.current.map((p) => p.identity)).toEqual(['me', 'a', 'b']);
    expect(result.current[0]?.isLocal).toBe(true);
    expect(getChatAuthors).not.toHaveBeenCalled();
  });

  it('reads once per opening, only unknown ids, and not again for loaded people', async () => {
    const tiles = [tile('a', 'Amy'), tile('b', 'Bob')];
    const known = { a: author('a', 'amy') };
    const { result, rerender } = renderHook(({ t, o }) => useCallPeople(t, o, known), { initialProps: { t: tiles, o: true } });
    await waitFor(() => expect(result.current.find((p) => p.identity === 'b')?.slug).toBe('s-b'));
    expect(getChatAuthors).toHaveBeenCalledTimes(1);
    expect(getChatAuthors).toHaveBeenCalledWith(['b']);
    expect(result.current.find((p) => p.identity === 'a')?.slug).toBe('amy');
    // A join while open, and a leave: rows change, no read for already-loaded people.
    rerender({ t: [tile('b', 'Bob')], o: true });
    expect(result.current.map((p) => p.identity)).toEqual(['b']);
    rerender({ t: [tile('b', 'Bob'), tile('c', 'Cy')], o: true });
    expect(result.current.map((p) => p.identity)).toEqual(['b', 'c']);
    expect(getChatAuthors).toHaveBeenCalledTimes(1);
    // Close and reopen: only the person not loaded yet is read.
    rerender({ t: [tile('b', 'Bob'), tile('c', 'Cy')], o: false });
    rerender({ t: [tile('b', 'Bob'), tile('c', 'Cy')], o: true });
    await waitFor(() => expect(getChatAuthors).toHaveBeenCalledTimes(2));
    expect(getChatAuthors).toHaveBeenLastCalledWith(['c']);
  });

  it('a roster change while the read is out still keeps its answer (the people are not left unlinked)', async () => {
    let answer: (rows: ReturnType<typeof author>[]) => void = () => undefined;
    getChatAuthors.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    const { result, rerender } = renderHook(({ t }) => useCallPeople(t, true), { initialProps: { t: [tile('b', 'Bob')] } });
    rerender({ t: [tile('b', 'Bob'), tile('c', 'Cy')] });
    answer([author('b', 's-b')]);
    await waitFor(() => expect(result.current.find((p) => p.identity === 'b')?.slug).toBe('s-b'));
  });

  it('a hidden tab reads nothing', () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      renderHook(() => useCallPeople([tile('b', 'Bob')], true));
      expect(getChatAuthors).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    }
  });

  it('a failed read leaves slug null, warns once, does not retry', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    getChatAuthors.mockRejectedValue(new Error('boom'));
    const tiles = [tile('a', 'Amy')];
    const { result, rerender } = renderHook(({ t }) => useCallPeople(t, true), { initialProps: { t: tiles } });
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    rerender({ t: [tile('a', 'Amy'), tile('b', 'Bob')] });
    expect(result.current.every((p) => p.slug === null)).toBe(true);
    expect(getChatAuthors).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('someone the read does not return has no slug', async () => {
    getChatAuthors.mockResolvedValue([author('a', 'amy')]);
    const { result } = renderHook(() => useCallPeople([tile('a', 'Amy'), tile('b', 'Bob')], true));
    await waitFor(() => expect(result.current.find((p) => p.identity === 'a')?.slug).toBe('amy'));
    expect(result.current.find((p) => p.identity === 'b')?.slug).toBeNull();
  });
});

describe('filterPeople', () => {
  const p = (name: string): CallPerson => ({ identity: name, name, isLocal: false, micMuted: false, slug: null, avatarUrl: null, avatarColor: null, hasPledged: false });
  it('matches case-insensitively on a trimmed query; empty returns all', () => {
    const all = [p('Amy Lee'), p('Bob')];
    expect(filterPeople(all, '  AMY ').map((x) => x.name)).toEqual(['Amy Lee']);
    expect(filterPeople(all, '   ')).toBe(all);
    expect(filterPeople(all, 'zzz')).toEqual([]);
  });
});

describe('CallPeoplePanel', () => {
  const person = (over: Partial<CallPerson>): CallPerson => ({ identity: 'x', name: 'Xena', isLocal: false, micMuted: false, slug: null, avatarUrl: null, avatarColor: null, hasPledged: false, ...over });

  // P1937 (founder decision, replacing P1777's new tab): the profile opens in this window; the call goes on under the call bar.
  it('row with slug is a link to the profile in this window; row without slug has none', () => {
    const people = [person({ identity: 'a', name: 'Amy', slug: 'amy lee' }), person({ identity: 'b', name: 'Bob' })];
    render(
      <MemoryRouter initialEntries={['/chats/c/x']}>
        <Routes>
          <Route path="/chats/c/x" element={<CallPeoplePanel onClose={() => {}} people={people} />} />
          <Route path="/p/:slug" element={<p>profile page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: "Open Amy's profile" });
    expect(link.getAttribute('href')).toBe('/p/amy%20lee');
    expect(link.getAttribute('target')).toBeNull();
    const rows = screen.getAllByTestId('call-people-row');
    expect(rows[1]?.querySelector('a')).toBeNull();
    expect(screen.getByText('People (2)')).toBeTruthy();
    fireEvent.click(link);
    expect(screen.getByText('profile page')).toBeTruthy();
  });

  // P1937 review round 1: a plain click closes the list and minimises the call screen itself (the same profile may already
  // be the page under the call, so no route change would do it); a Ctrl or Cmd click is left to the browser; a guest's
  // panel has no link even when the caller forgets to say so.
  function withCall(held: boolean, onClose = vi.fn()) {
    const setScreenOpen = vi.fn();
    const people = [person({ identity: 'a', name: 'Amy', slug: 'amy' })];
    render(
      <CallContext.Provider value={{ held, setScreenOpen } as unknown as CallContextValue}>
        <MemoryRouter initialEntries={['/p/amy']}>
          <CallPeoplePanel onClose={onClose} people={people} />
        </MemoryRouter>
      </CallContext.Provider>,
    );
    return { setScreenOpen, onClose };
  }

  it('a plain click on a name closes the list and minimises the call screen, even on that profile already', () => {
    const { setScreenOpen, onClose } = withCall(false);
    fireEvent.click(screen.getByRole('link', { name: "Open Amy's profile" }));
    expect(setScreenOpen).toHaveBeenCalledWith(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a Ctrl or Cmd click is left to the browser: the call screen and the list stay', () => {
    const { setScreenOpen, onClose } = withCall(false);
    fireEvent.click(screen.getByRole('link', { name: "Open Amy's profile" }), { ctrlKey: true });
    fireEvent.click(screen.getByRole('link', { name: "Open Amy's profile" }), { metaKey: true });
    expect(setScreenOpen).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a guest (held account) gets no profile link even with profileLinks left on', () => {
    withCall(true);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('shows You and the mic-off marker', () => {
    render(<CallPeoplePanel onClose={() => {}} people={[person({ identity: 'me', name: 'Me', isLocal: true, micMuted: true }), person({ identity: 'b', name: 'Bob' })]} />);
    expect(screen.getByText('You')).toBeTruthy();
    expect(screen.getAllByText('Microphone off')).toHaveLength(1);
  });

  it('search filters and shows the empty line', () => {
    render(<CallPeoplePanel onClose={() => {}} people={[person({ identity: 'a', name: 'Amy' }), person({ identity: 'b', name: 'Bob' })]} />);
    fireEvent.change(screen.getByTestId('call-people-search'), { target: { value: 'bo' } });
    expect(screen.getAllByTestId('call-people-row')).toHaveLength(1);
    fireEvent.change(screen.getByTestId('call-people-search'), { target: { value: 'qq' } });
    expect(screen.getByText('Nobody by that name')).toBeTruthy();
  });

  it('Escape and the close button call onClose; Escape does not bubble', () => {
    const onClose = vi.fn();
    const outer = vi.fn();
    render(<div role="presentation" onKeyDown={outer}><CallPeoplePanel onClose={onClose} people={[person({})]} /></div>);
    fireEvent.keyDown(screen.getByTestId('call-people-search'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('call-people-close'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
