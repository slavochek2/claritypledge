/**
 * P1770: the call-notification card. When it shows (a connected call ended in this tab), and what each answer does.
 * The second part is P1711's strip tests, moved to the card.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown }, perm: { value: 'default' as string }, askNotifications: vi.fn(), ios: { value: false },
}));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => h.ios.value }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => h.perm.value, askNotifications: h.askNotifications }));

import { CallNotifyCard } from '@/app/pages/chat/call/CallNotifyCard';
import { noteCallEnded, resetCardMemory, subscribeCard } from '@/app/pages/chat/call/call-notify-card-state';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetCardMemory();
  h.ctx.value = fakeCtx();
  h.perm.value = 'default';
  h.ios.value = false;
  h.askNotifications.mockReset();
});

/** Renders the card and walks the call through these statuses. */
function walk(...statuses: string[]) {
  h.ctx.value = fakeCtx();
  const view = render(<CallNotifyCard />);
  const to = (status: string, over: Partial<CallContextValue> = {}) => {
    h.ctx.value = fakeCtx({ call: fakeCall({ status: status as never }), ...over });
    view.rerender(<CallNotifyCard />);
  };
  statuses.forEach((s) => to(s));
  return { view, to };
}
const offer = () => screen.queryByTestId('call-notify-offer');

describe('P1770 when the card shows', () => {
  it('not during a connected call; once it has ended', () => {
    const { to } = walk('joining', 'in-call');
    expect(offer()).toBeNull();
    to('leaving');
    expect(offer()).toBeNull();
    to('idle');
    expect(offer()).toBeTruthy();
  });
  it('after a connected call that dropped (failed)', () => {
    walk('joining', 'in-call', 'failed');
    expect(offer()).toBeTruthy();
  });
  it('a call that never connects brings nothing', () => {
    walk('joining', 'leaving', 'idle');
    expect(offer()).toBeNull();
  });
  it('a page load brings nothing, even where P1711 noted an earlier call', () => {
    localStorage.setItem('cp.calls.used', '1');
    render(<CallNotifyCard />);
    expect(offer()).toBeNull();
    expect(localStorage.getItem('cp.calls.used'), 'the old flag is cleared').toBeNull();
  });
  it('a call lost while reconnecting still counts', () => {
    walk('in-call', 'reconnecting', 'failed');
    expect(offer()).toBeTruthy();
  });
  it('a refusal given during a ring still shows its note once the ring ends', async () => {
    let answer: (p: string) => void = () => {};
    h.askNotifications.mockImplementation(() => new Promise((r) => { answer = r; }));
    const { to } = walk('in-call', 'idle');
    fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn }));
    to('idle', { direct: fakeDirect({ incoming: {} as never }) });
    h.perm.value = 'denied';
    await act(async () => { answer('denied'); });
    to('idle');
    expect(screen.getByTestId('call-notify-note').textContent).toContain(CALL_SCREEN_COPY.onlyWhileOpen);
  });
  it('the question reaches screen readers as a change: empty first, then the words', async () => {
    walk('in-call', 'idle');
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('');
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(status.textContent).toBe(CALL_SCREEN_COPY.notifyOffer);
  });
  it('another tab\'s storage write is heard only for the card\'s key or a clear', () => {
    const heard = vi.fn();
    const stop = subscribeCard(heard);
    const send = (key: string | null, area: unknown) =>
      window.dispatchEvent(Object.defineProperty(new StorageEvent('storage', { key }), 'storageArea', { value: area }));
    send('sb-auth-token', localStorage);
    send(null, sessionStorage);
    expect(heard).not.toHaveBeenCalled();
    send('cp.callNotifyBanner.hidden', localStorage);
    send(null, localStorage);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    send(null, localStorage);
    expect(heard).toHaveBeenCalledTimes(2);
  });
  it('hides during a ring and the next call, and takes no focus', () => {
    const { to } = walk('in-call', 'idle');
    expect(document.activeElement).toBe(document.body);
    to('idle', { direct: fakeDirect({ incoming: {} as never }) });
    expect(offer()).toBeNull();
    to('idle', { direct: fakeDirect({ outgoing: {} as never }) });
    expect(offer()).toBeNull();
    to('joining');
    expect(offer()).toBeNull();
    to('idle');
    expect(offer()).toBeTruthy();
  });
  it('another account, or signed out: nothing', () => {
    const { to } = walk('in-call', 'idle');
    to('idle', { account: 'u2' });
    expect(offer()).toBeNull();
    to('idle', { account: null });
    expect(offer()).toBeNull();
  });
  it('an account change during the call brings nothing to the next account', () => {
    const { to } = walk('in-call');
    to('idle', { account: 'u2' });
    expect(offer()).toBeNull();
  });
  it('an earlier Not now on the strip still counts', () => {
    localStorage.setItem('cp.callNotifyBanner.hidden', '1');
    walk('in-call', 'idle');
    expect(offer()).toBeNull();
  });
  it('allowed: the card goes and stays closed', async () => {
    h.askNotifications.mockResolvedValue('granted');
    walk('in-call', 'idle');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn })); });
    expect(offer()).toBeNull();
    expect(localStorage.getItem('cp.callNotifyBanner.hidden')).toBe('1');
  });
});

describe('P1770 the card\'s answers (from P1711\'s strip)', () => {
  it('nothing until a call ended here; then it shows at once', () => {
    h.perm.value = 'default';
    render(<CallNotifyCard />);
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
    act(() => noteCallEnded('u1'));
    expect(screen.getByTestId('call-notify-offer').textContent).toContain(CALL_SCREEN_COPY.notifyOffer);
    // New (review round 13, Gemini 5): the offer is a region named by its own text.
    expect(screen.getByRole('region', { name: CALL_SCREEN_COPY.notifyOffer })).toBe(screen.getByTestId('call-notify-offer'));
  });
  it('nothing once notifications are allowed, or where the browser has none', () => {
    noteCallEnded('u1');
    for (const perm of ['granted', 'unsupported']) {
      h.perm.value = perm;
      const view = render(<CallNotifyCard />);
      expect(screen.queryByTestId('call-notify-offer')).toBeNull();
      view.unmount();
    }
  });
  // New (review round 14, Codex 3): an iPhone or iPad gets a notice only, never a notification, even where its browser
  // offers them (a Home Screen app), so the offer would promise ringing that never comes. The first test is the control.
  it('nothing on an iPhone or iPad, even where the browser offers notifications', () => {
    h.perm.value = 'default';
    h.ios.value = true;
    try {
      noteCallEnded('u1');
      render(<CallNotifyCard />);
      expect(screen.queryByTestId('call-notify-offer')).toBeNull();
    } finally {
      h.ios.value = false;
    }
  });
  it('closed in another tab, or allowed there: this tab\'s line goes too (review, Gemini 6, Codex 5)', () => {
    h.perm.value = 'default';
    noteCallEnded('u1');
    render(<CallNotifyCard />);
    expect(screen.getByTestId('call-notify-offer')).toBeTruthy();
    localStorage.setItem('cp.callNotifyBanner.hidden', '1');
    // Changed (review round 51, Gemini 4 and Codex 4): the event a real browser sends, naming the key and local storage, so
    // the close is heard through its own key rather than as a storage clear. The setup file's localStorage is a plain object,
    // which jsdom refuses as `storageArea`, so the area is set afterwards.
    const closed = Object.defineProperty(new StorageEvent('storage', { key: 'cp.callNotifyBanner.hidden' }), 'storageArea', { value: localStorage });
    act(() => void window.dispatchEvent(closed));
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
  });
  it('allowed in another tab: the line goes when this tab is back in front (review, Codex 5)', () => {
    h.perm.value = 'default';
    noteCallEnded('u1');
    render(<CallNotifyCard />);
    h.perm.value = 'granted';
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
  });
  it('storage that cannot be written (full or blocked): Not now still closes the line for this page (review round 2, Codex 8)', () => {
    h.perm.value = 'default';
    noteCallEnded('u1');
    render(<CallNotifyCard />);
    // Changed (review round 86, Codex 3): the test setup replaces localStorage with a plain object, so a spy on
    // Storage.prototype never threw; the throwing write is now on the object the banner writes to, and is checked to run.
    const set = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    // Restored whatever happens, so a failure here cannot leave later tests with a storage that throws (round 87, Gemini 2).
    try {
      fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyNotNow }));
      expect(set).toHaveBeenCalled();
    } finally {
      set.mockRestore();
    }
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
  });
  // New (review round 87, Gemini 3): storage blocked for reading and writing from the start (a private window that refuses
  // it): a call still brings the offer for this page, and Not now still closes it.
  it('storage blocked for reading and writing from the start: the offer still shows after a call, and Not now closes it', () => {
    h.perm.value = 'default';
    const fail = () => { throw new Error('SecurityError'); };
    const get = vi.spyOn(localStorage, 'getItem').mockImplementation(fail);
    const set = vi.spyOn(localStorage, 'setItem').mockImplementation(fail);
    try {
      noteCallEnded('u1');
      render(<CallNotifyCard />);
      expect(screen.getByTestId('call-notify-offer')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyNotNow }));
      expect(screen.queryByTestId('call-notify-offer')).toBeNull();
      expect(get).toHaveBeenCalled();
      expect(set).toHaveBeenCalled();
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });
  it('Not now hides it for good in this browser', () => {
    h.perm.value = 'default';
    noteCallEnded('u1');
    const view = render(<CallNotifyCard />);
    fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyNotNow }));
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
    view.unmount();
    render(<CallNotifyCard />);
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
  });
  it('Turn on asks the browser; after a refusal there, the line says calls ring only while ClarityPledge is open', async () => {
    h.perm.value = 'default';
    h.askNotifications.mockResolvedValue('denied');
    noteCallEnded('u1');
    render(<CallNotifyCard />);
    // Changed (review round 15, Codex 3): Turn on is focused first, as a real press leaves it; focus now moves only from it.
    const turnOn = screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn });
    turnOn.focus();
    const status = screen.getByRole('status');
    await act(async () => {
      fireEvent.click(turnOn);
    });
    expect(h.askNotifications).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('call-notify-note').textContent).toContain(CALL_SCREEN_COPY.onlyWhileOpen);
    // New (review round 14, Gemini 3): Turn on had focus and is gone, so focus moves to the note's Close, and only the
    // note's text is the live status, not the button with it.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyClose }));
    expect(screen.getByRole('status')).toBe(status);
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(status.textContent).toBe(CALL_SCREEN_COPY.onlyWhileOpen);
  });
  // New (review round 16, Gemini 4): a tap that leaves the button unfocused (Safari) still takes focus to Close after a
  // refusal, as a keyboard press does. jsdom's click does not focus, as Safari's tap does not.
  it('a tap on Turn on, then a refusal, moves focus to Close', async () => {
    h.perm.value = 'default';
    h.askNotifications.mockResolvedValue('denied');
    noteCallEnded('u1');
    render(<CallNotifyCard />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn }));
    });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyClose }));
  });
  // New (review round 16, Codex 3): the tab coming back to front while its own question is open re-reads nothing, so Turn
  // on is still there when the refusal arrives and focus moves from it to Close.
  it('a window focus while the browser is asking does not pre-empt the answer', async () => {
    h.perm.value = 'default';
    let answer: (p: string) => void = () => {};
    h.askNotifications.mockImplementation(() => new Promise((r) => { answer = r; }));
    noteCallEnded('u1');
    render(<CallNotifyCard />);
    const turnOn = screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn });
    turnOn.focus();
    fireEvent.click(turnOn);
    h.perm.value = 'denied';
    act(() => { window.dispatchEvent(new Event('focus')); });
    expect(screen.getByTestId('call-notify-offer')).toBeTruthy();
    await act(async () => { answer('denied'); });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyClose }));
  });
  // New (review round 15, Codex 3): someone who moved on while the browser asked keeps their place.
  it('a refusal that arrives after focus moved elsewhere leaves focus where it is', async () => {
    h.perm.value = 'default';
    let answer: (p: string) => void = () => {};
    h.askNotifications.mockImplementation(() => new Promise((r) => { answer = r; }));
    noteCallEnded('u1');
    render(
      <>
        <CallNotifyCard />
        <input aria-label="search" />
      </>,
    );
    const turnOn = screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn });
    turnOn.focus();
    fireEvent.click(turnOn);
    const search = screen.getByRole('textbox', { name: 'search' });
    search.focus();
    await act(async () => { answer('denied'); });
    expect(screen.getByTestId('call-notify-note')).toBeTruthy();
    expect(document.activeElement).toBe(search);
  });
  it('while the browser is asking, a second press does not ask again; closing its question unanswered closes the card', async () => {
    h.perm.value = 'default';
    let answer: (p: string) => void = () => {};
    h.askNotifications.mockImplementation(() => new Promise((r) => { answer = r; }));
    noteCallEnded('u1');
    render(<CallNotifyCard />);
    const btn = screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(h.askNotifications).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    await act(async () => { answer('default'); });
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
    expect(localStorage.getItem('cp.callNotifyBanner.hidden')).toBe('1');
  });
  it('a browser that refused before shows nothing (the note is only for a refusal given here)', () => {
    h.perm.value = 'denied';
    noteCallEnded('u1');
    render(<CallNotifyCard />);
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
    expect(screen.queryByTestId('call-notify-note')).toBeNull();
  });
});
