/**
 * P1865 §1 to §4: the host's People list. The controls render only for the host, Mute all follows its rule, every question
 * and message is the spec's words, a refusal ("not the host") makes the controls disappear, and the removed section is not
 * filtered by the search field.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/app/data/chat-ui-helpers', () => ({ getChatAuthors: vi.fn(async () => []) }));
const { toast, hostAct, readHostView } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
  hostAct: vi.fn(),
  readHostView: vi.fn(),
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/calls/host-controls', () => ({
  hostAct: (...a: unknown[]) => hostAct(...a),
  readHostView: (...a: unknown[]) => readHostView(...a),
  readRemovedMe: vi.fn(),
}));

import { CallPeoplePanel } from '@/app/components/calls/CallPeoplePanel';
import type { CallPerson } from '@/app/components/calls/use-call-people';
import { useHostControls, type HostPeople } from '@/app/components/calls/use-host-controls';

const person = (identity: string, name: string, over: Partial<CallPerson> = {}): CallPerson => ({
  identity, name, isLocal: false, micMuted: false, slug: null, avatarUrl: null, avatarColor: null, hasPledged: false, ...over,
});
const me = person('me', 'Me', { isLocal: true });
const host = (over: Partial<HostPeople> = {}): HostPeople => ({ removed: [], isEvent: false, act: vi.fn(async () => undefined), ...over });
const panel = (people: CallPerson[], h: HostPeople | null, guestIds?: ReadonlySet<string>) =>
  render(<CallPeoplePanel people={people} onClose={() => undefined} host={h} guestIds={guestIds} />);

beforeEach(() => {
  hostAct.mockReset();
  readHostView.mockReset();
  toast.mockReset();
  toast.error.mockReset();
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});
afterEach(cleanup);

describe('P1865: who sees the controls', () => {
  it('nobody but the host: the plain panel has no host controls', () => {
    panel([me, person('a', 'Amy'), person('b', 'Bob')], null);
    expect(screen.queryByRole('button', { name: /^Mute /i })).toBeNull();
    expect(screen.queryByTestId('host-more')).toBeNull();
    expect(screen.queryByTestId('host-mute-all')).toBeNull();
    expect(screen.queryByTestId('host-removed-section')).toBeNull();
  });

  it('the host: a blue Mute button and a menu on each other person, none on their own row', () => {
    panel([me, person('a', 'Amy'), person('b', 'Bob')], host());
    expect(screen.getByRole('button', { name: 'Mute Amy' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mute Bob' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mute Me' })).toBeNull();
    const own = screen.getAllByTestId('call-people-row').find((r) => r.getAttribute('data-identity') === 'me')!;
    expect(within(own).queryByRole('button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Mute Amy' }).className).toMatch(/text-blue/);
  });

  it('a person whose microphone is off has the crossed-out icon, not a Mute button; the menu stays', () => {
    panel([me, person('a', 'Amy', { micMuted: true })], host());
    expect(screen.queryByRole('button', { name: 'Mute Amy' })).toBeNull();
    expect(screen.getByText('Microphone off')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'More for Amy' })).toBeInTheDocument();
  });

  it('every control is at least 40 px high, and a long name truncates before a control', () => {
    panel([me, person('a', 'A very long name that must be cut off before any control')], host());
    for (const b of [screen.getByRole('button', { name: /^Mute A very/ }), screen.getByTestId('host-more')]) {
      expect(b.className).toMatch(/h-10/);
    }
    const row = screen.getAllByTestId('call-people-row').find((r) => r.getAttribute('data-identity') === 'a')!;
    expect(row.querySelector('.truncate')).not.toBeNull();
    expect(row.className).toMatch(/flex/);
  });
});

describe('P1865: Mute all', () => {
  const onOthers = (n: number) => [me, ...Array.from({ length: n }, (_, i) => person(`p${i}`, `Person ${i}`))];

  it('is not shown with 0 or 1 other people on, and is there with 2 (never greyed out)', () => {
    const { unmount } = panel(onOthers(0), host());
    expect(screen.queryByTestId('host-mute-all')).toBeNull();
    unmount();
    const one = panel(onOthers(1), host());
    expect(screen.queryByTestId('host-mute-all')).toBeNull();
    one.unmount();
    panel([...onOthers(2), person('x', 'Muted Max', { micMuted: true })], host());
    const button = screen.getByRole('button', { name: 'Mute all' });
    expect(button).not.toBeDisabled();
  });

  it('two others on but one of them muted themselves: only one is on, no Mute all', () => {
    panel([me, person('a', 'Amy'), person('b', 'Bob', { micMuted: true })], host());
    expect(screen.queryByTestId('host-mute-all')).toBeNull();
  });

  it('an open question stays open when someone mutes themselves meanwhile; Mute all still mutes the rest', async () => {
    const h = host();
    const { rerender } = panel(onOthers(2), h);
    fireEvent.click(screen.getByTestId('host-mute-all'));
    expect(await screen.findByTestId('host-confirm')).toBeInTheDocument();
    rerender(<CallPeoplePanel people={[me, person('p0', 'Person 0'), person('p1', 'Person 1', { micMuted: true })]} onClose={() => undefined} host={h} />);
    expect(screen.getByTestId('host-confirm')).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('host-confirm')).getByRole('button', { name: 'Mute all' }));
    expect(h.act).toHaveBeenCalledWith('mute_all');
  });

  it('asks the spec\'s question and mutes everyone whatever the search field holds', async () => {
    const h = host();
    panel(onOthers(3), h);
    fireEvent.change(screen.getByTestId('call-people-search'), { target: { value: 'Person 1' } });
    expect(screen.getAllByTestId('call-people-row')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('host-mute-all'));
    expect(await screen.findByText('Mute everyone except you? They can unmute themselves.')).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('host-confirm')).getByRole('button', { name: 'Mute all' }));
    expect(h.act).toHaveBeenCalledTimes(1);
    expect(h.act).toHaveBeenCalledWith('mute_all');
  });
});

describe('P1865: the questions', () => {
  it('Mute: the spec\'s question; Cancel does nothing; Mute asks for that person', async () => {
    const h = host();
    panel([me, person('a', 'Amy')], h);
    fireEvent.click(screen.getByRole('button', { name: 'Mute Amy' }));
    expect(await screen.findByText('Mute Amy for everyone in the call? Only Amy can unmute themselves.')).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('host-confirm')).getByRole('button', { name: 'Cancel' }));
    expect(h.act).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Mute Amy' }));
    fireEvent.click(within(await screen.findByTestId('host-confirm')).getByRole('button', { name: 'Mute' }));
    expect(h.act).toHaveBeenCalledWith('mute', 'a', 'Amy');
  });

  async function askRemove(h: HostPeople, guests?: ReadonlySet<string>) {
    panel([me, person('a', 'Amy')], h, guests);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('host-more'));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove from the call' }));
    return within(await screen.findByTestId('host-confirm'));
  }

  it('Remove a member: the spec\'s question, and no sentence about the registration in a chat call', async () => {
    const h = host();
    const d = await askRemove(h);
    expect(d.getByText("Remove Amy from this call? They can't come back unless you let them back in.")).toBeInTheDocument();
    expect(d.queryByText('Their event registration stays.')).toBeNull();
    fireEvent.click(d.getByRole('button', { name: 'Remove' }));
    expect(h.act).toHaveBeenCalledWith('remove', 'a', 'Amy');
  });

  it('Remove in an event call adds the sentence about the registration', async () => {
    const d = await askRemove(host({ isEvent: true }));
    expect(d.getByText("Remove Amy from this call? They can't come back unless you let them back in.")).toBeInTheDocument();
    expect(d.getByText('Their event registration stays.')).toBeInTheDocument();
  });

  it('Remove a guest: the meeting wording', async () => {
    const d = await askRemove(host(), new Set(['a']));
    expect(d.getByText('Remove Amy from this meeting? They can ask to join again.')).toBeInTheDocument();
    expect(d.queryByText(/event registration/)).toBeNull();
  });
});

describe('P1865: the removed section', () => {
  it('lists each removed person with Let back in, and the search field does not filter it', () => {
    const h = host({ removed: [{ id: 'r1', name: 'Rae' }, { id: 'r2', name: 'Ray' }] });
    panel([me, person('a', 'Amy')], h);
    fireEvent.change(screen.getByTestId('call-people-search'), { target: { value: 'zzz' } });
    expect(screen.getByText('Nobody by that name')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Removed from this call' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Let back in' })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Let back in' })[1]!);
    expect(h.act).toHaveBeenCalledWith('let_in', 'r2', 'Ray');
  });

  it('is absent while nobody is removed', () => {
    panel([me, person('a', 'Amy')], host());
    expect(screen.queryByText('Removed from this call')).toBeNull();
  });
});

/** One press of the host, inside act (the hook sets state when the re-read answers). */
const press = (r: { current: HostPeople | null }, ...args: Parameters<HostPeople['act']>) => act(async () => { await r.current!.act(...args); });

describe('P1865: useHostControls', () => {
  const asHost = { isHost: true, removed: [{ id: 'r1', name: 'Rae' }] };

  it('two quick removals: the older re-read answering last does not drop the second removed person', async () => {
    readHostView.mockResolvedValueOnce({ isHost: true, removed: [] });
    const { result } = renderHook(() => useHostControls('call-1', true, false));
    await waitFor(() => expect(result.current).not.toBeNull());
    hostAct.mockResolvedValue({ outcome: 'ok' });
    let first!: (v: unknown) => void;
    readHostView.mockImplementationOnce(() => new Promise((r) => { first = r; }));
    readHostView.mockResolvedValueOnce({ isHost: true, removed: [{ id: 'a', name: 'Amy' }, { id: 'b', name: 'Bob' }] });
    let one!: Promise<void>;
    await act(async () => { one = result.current!.act('remove', 'a', 'Amy'); await Promise.resolve(); });
    await press(result, 'remove', 'b', 'Bob');
    expect(result.current?.removed.map((r) => r.id)).toEqual(['a', 'b']);
    await act(async () => { first({ isHost: true, removed: [{ id: 'a', name: 'Amy' }] }); await one; });
    expect(result.current?.removed.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('an action answered while the page is hidden re-reads once the page is back, so the removed person shows', async () => {
    readHostView.mockResolvedValueOnce({ isHost: true, removed: [] });
    const { result } = renderHook(() => useHostControls('call-1', true, false));
    await waitFor(() => expect(result.current).not.toBeNull());
    hostAct.mockResolvedValue({ outcome: 'ok' });
    let state = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    readHostView.mockResolvedValue({ isHost: true, removed: [{ id: 'a', name: 'Amy' }] });
    await press(result, 'remove', 'a', 'Amy');
    expect(result.current?.removed).toEqual([]);
    state = 'visible';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(result.current?.removed.map((r) => r.id)).toEqual(['a']));
  });

  it('reads the host view once on opening, and nothing when it is not a host call or the page is hidden', async () => {
    readHostView.mockResolvedValue(asHost);
    const { result } = renderHook(() => useHostControls('call-1', true, false));
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.removed).toEqual([{ id: 'r1', name: 'Rae' }]);
    expect(readHostView).toHaveBeenCalledTimes(1);
    expect(readHostView).toHaveBeenCalledWith('call-1');

    readHostView.mockClear();
    renderHook(() => useHostControls('call-1', false, false));
    renderHook(() => useHostControls(null, true, false));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    renderHook(() => useHostControls('call-1', true, false));
    await Promise.resolve();
    expect(readHostView).not.toHaveBeenCalled();
  });

  it('a person who is not the host has no controls', async () => {
    readHostView.mockResolvedValue({ isHost: false, removed: [] });
    const { result } = renderHook(() => useHostControls('call-1', true, false));
    await waitFor(() => expect(readHostView).toHaveBeenCalled());
    expect(result.current).toBeNull();
  });

  it('says what happened, in the spec\'s words, and re-reads once after each action', async () => {
    readHostView.mockResolvedValue(asHost);
    const { result } = renderHook(() => useHostControls('call-1', true, false));
    await waitFor(() => expect(result.current).not.toBeNull());

    hostAct.mockResolvedValueOnce({ outcome: 'ok', guest: false });
    await press(result, 'mute', 'a', 'Amy');
    expect(toast).toHaveBeenLastCalledWith('You muted Amy');
    expect(hostAct).toHaveBeenLastCalledWith({ action: 'mute', callId: 'call-1', target: 'a' });
    expect(readHostView).toHaveBeenCalledTimes(2);

    hostAct.mockResolvedValueOnce({ outcome: 'ok', guest: false });
    await press(result, 'mute_all');
    expect(toast).toHaveBeenLastCalledWith('You muted everyone');

    hostAct.mockResolvedValueOnce({ outcome: 'ok', guest: false });
    await press(result, 'remove', 'a', 'Amy');
    expect(toast).toHaveBeenLastCalledWith('You removed Amy');
    expect(readHostView).toHaveBeenCalledTimes(4);
  });

  it('the failure lines: mute, remove, and Mute all that reached only some people', async () => {
    readHostView.mockResolvedValue(asHost);
    const { result } = renderHook(() => useHostControls('call-1', true, false));
    await waitFor(() => expect(result.current).not.toBeNull());
    hostAct.mockResolvedValueOnce({ outcome: 'failed', guest: false });
    await press(result, 'mute', 'a', 'Amy');
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't mute Amy. Please try again.");
    hostAct.mockResolvedValueOnce({ outcome: 'failed', guest: false });
    await press(result, 'remove', 'a', 'Amy');
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't remove Amy. Please try again.");
    hostAct.mockResolvedValueOnce({ outcome: 'partial', guest: false });
    await press(result, 'mute_all');
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't mute everyone. Please try again.");
    expect(hostAct).toHaveBeenCalledTimes(3); // one request per press, no retry
  });

  it('no longer the host: nothing is said and the controls disappear', async () => {
    readHostView.mockResolvedValueOnce(asHost).mockResolvedValueOnce({ isHost: false, removed: [] });
    const { result } = renderHook(() => useHostControls('call-1', true, false));
    await waitFor(() => expect(result.current).not.toBeNull());
    hostAct.mockResolvedValueOnce({ outcome: 'not_host', guest: false });
    await press(result, 'mute', 'a', 'Amy');
    expect(toast).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current).toBeNull());
  });
});
