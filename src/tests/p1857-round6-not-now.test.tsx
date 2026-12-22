/**
 * P1857 round 6, D81: the other person pressed Not now. The notice says "{name}: not now" for a few seconds, the request on
 * screen closes and the panel is put back as it was before it, and a phone's sheet does not stay. Round 9, D113: the notice
 * is one of the call's notices at the top, shown for noticeMs of its words.
 */
import { useState } from 'react';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListeningRound } from '@/app/data/call-listening-game';

const h = vi.hoisted(() => ({ reason: vi.fn() }));
vi.mock('@/app/data/call-listening-game', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/call-listening-game')>()),
  getListeningDeclineReason: h.reason,
}));

import { CallNoticeList } from '@/app/components/calls/room/CallNoticeList';
import { clearCallNotices, noticeMs } from '@/app/components/calls/room/call-notices';
import { forgetWaitingRequests, useNotNowNotice } from '@/app/components/calls/room/use-not-now';
import { useDesktopRoundEnd, useRoundPanel } from '@/app/components/calls/use-round-panel';
import { usePhoneRoundOver } from '@/app/components/calls/use-phone-round-over';

const ME = 'user-id-1';
const THEM = 'user-id-2';
let n = 0;
/** A fresh request each time: the notice remembers which requests it has seen waiting. */
const fresh = () => { n += 1; return `request-${n}`; };
const req = (id: string, status: string, over: object = {}) => ({ id, status, speakerId: ME, starterId: ME, partnerId: THEM, listenerId: THEM, threadRootId: `root-${id}`, endedBy: null, ...over }) as unknown as ListeningRound;

const hidden = (is: boolean) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (is ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => { vi.useFakeTimers(); clearCallNotices(); h.reason.mockResolvedValue('Not now'); });
afterEach(() => { cleanup(); hidden(false); vi.useRealTimers(); vi.clearAllMocks(); });

const game = (rounds: ListeningRound[]) => ({ listening: { rounds }, authorNames: { [THEM]: 'Grace', [ME]: 'Ada' } });
/** The call's part that says it: the hook, and the list at the top that shows it. */
function NotNowNotice({ game: g, userId }: { game: ReturnType<typeof game>; userId: string }) {
  useNotNowNotice(g.listening.rounds, userId, g.authorNames);
  return <CallNoticeList onOpenChat={() => undefined} />;
}
const NOT_NOW_MS = noticeMs('Grace: not now');
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const notice = () => screen.queryByTestId('listening-not-now-notice');

describe('D81: the notice "{name}: not now"', () => {
  it('D113: shows once for a request seen waiting, and is gone after its notice time', async () => {
    const id = fresh();
    const view = render(<NotNowNotice game={game([req(id, 'pending')])} userId={ME} />);
    expect(notice()).toBeNull();
    view.rerender(<NotNowNotice game={game([req(id, 'declined')])} userId={ME} />);
    await flush();
    expect(notice()).toHaveTextContent('Grace: not now');
    await act(async () => { await vi.advanceTimersByTimeAsync(NOT_NOW_MS - 100); });
    expect(notice()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(notice()).toBeNull();
  });

  it('is not said for a request that was already declined when first seen', async () => {
    render(<NotNowNotice game={game([req(fresh(), 'declined')])} userId={ME} />);
    await flush();
    expect(notice()).toBeNull();
  });

  it('is not said in the next call for a request that waited in the one before; in the same call it still is', async () => {
    for (const anotherCall of [true, false]) {
      const id = fresh();
      render(<NotNowNotice game={game([req(id, 'pending')])} userId={ME} />).unmount();
      if (anotherCall) { forgetWaitingRequests(); clearCallNotices(); }
      render(<NotNowNotice game={game([req(id, 'declined')])} userId={ME} />);
      await flush();
      expect(notice() === null).toBe(anotherCall);
      cleanup();
      clearCallNotices();
    }
  });

  it('is not said for a withdrawn request, for one that ran out, or for a request someone else asked of you', async () => {
    for (const end of ['cancelled', 'expired']) {
      const id = fresh();
      const v = render(<NotNowNotice game={game([req(id, 'pending')])} userId={ME} />);
      v.rerender(<NotNowNotice game={game([req(id, end)])} userId={ME} />);
      await flush();
      expect(notice()).toBeNull();
      v.unmount();
    }
    const asked = fresh();
    const mine = (status: string) => req(asked, status, { speakerId: THEM, starterId: THEM, partnerId: ME, listenerId: ME });
    const v = render(<NotNowNotice game={game([mine('pending')])} userId={ME} />);
    v.rerender(<NotNowNotice game={game([mine('declined')])} userId={ME} />);
    await flush();
    expect(notice()).toBeNull();
  });

  it('comes after a tab that was hidden is shown, and its time counts from then', async () => {
    const id = fresh();
    const v = render(<NotNowNotice game={game([req(id, 'pending')])} userId={ME} />);
    act(() => hidden(true));
    v.rerender(<NotNowNotice game={game([req(id, 'declined')])} userId={ME} />);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(NOT_NOW_MS * 3); });
    expect(h.reason).not.toHaveBeenCalled(); // a hidden tab reads nothing (metered-services rule 3)
    act(() => hidden(false));
    await flush();
    expect(h.reason).toHaveBeenCalledTimes(1);
    expect(notice()).toHaveTextContent('Grace: not now');
    await act(async () => { await vi.advanceTimersByTimeAsync(NOT_NOW_MS - 100); });
    expect(notice()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(notice()).toBeNull();
  });

  it('is still said when the component was unmounted meanwhile (a minimised call)', async () => {
    const id = fresh();
    const first = render(<NotNowNotice game={game([req(id, 'pending')])} userId={ME} />);
    first.unmount();
    render(<NotNowNotice game={game([req(id, 'declined')])} userId={ME} />);
    await flush();
    expect(notice()).toHaveTextContent('Grace: not now');
  });

  it('is still said when the call was minimised while its answer was being read', async () => {
    const id = fresh();
    let answer: (reason: string) => void = () => undefined;
    h.reason.mockImplementationOnce(() => new Promise<string>((resolve) => { answer = resolve; }));
    const first = render(<NotNowNotice game={game([req(id, 'pending')])} userId={ME} />);
    first.rerender(<NotNowNotice game={game([req(id, 'declined')])} userId={ME} />);
    await flush();
    first.unmount();
    answer('Not now');
    await flush();
    const second = render(<NotNowNotice game={game([req(id, 'declined')])} userId={ME} />);
    await flush();
    expect(notice()).toHaveTextContent('Grace: not now');
    second.unmount(); // minimised before it was said to the end: said again
    const third = render(<NotNowNotice game={game([req(id, 'declined')])} userId={ME} />);
    await flush();
    expect(notice()).toHaveTextContent('Grace: not now');
    await act(async () => { await vi.advanceTimersByTimeAsync(NOT_NOW_MS); });
    expect(notice()).toBeNull();
    third.unmount();
    render(<NotNowNotice game={game([req(id, 'declined')])} userId={ME} />); // once said, not again
    await flush();
    expect(notice()).toBeNull();
  });
});

describe('D81: the panel is put back as it was', () => {
  const end = (before: boolean | null, shownRoot: string | null, mirrorInFront = false, status = 'declined', startedBefore = false) => {
    const panel = { beforeRound: { current: before }, setChatOpen: vi.fn(), setActiveThreadId: vi.fn(), shownRoot, mirrorInFront };
    const id = fresh();
    const hook = renderHook(({ open, rounds }) => useDesktopRoundEnd(true, open, rounds, ME, panel), {
      initialProps: { open: `root-${id}` as string | null, rounds: [req(id, startedBefore ? 'active' : 'pending')] },
    });
    hook.rerender({ open: null, rounds: [req(id, status, status === 'ended' ? { endedBy: THEM } : {})] });
    return { panel, root: `root-${id}` };
  };

  it('declined while the request\'s thread is in front: the chat comes back open if it was open, closed if it was not', () => {
    for (const was of [false, true]) {
      const id = fresh();
      const panel = { beforeRound: { current: was as boolean | null }, setChatOpen: vi.fn(), setActiveThreadId: vi.fn(), shownRoot: `root-${id}`, mirrorInFront: false };
      const hook = renderHook(({ open, rounds }) => useDesktopRoundEnd(true, open, rounds, ME, panel), { initialProps: { open: `root-${id}` as string | null, rounds: [req(id, 'pending')] } });
      hook.rerender({ open: null, rounds: [req(id, 'declined')] });
      expect(panel.setActiveThreadId).toHaveBeenCalledWith(null);
      expect(panel.setChatOpen).toHaveBeenCalledWith(was);
    }
  });

  it('hidden and brought back with "Back to round": Not now closes the panel; brought back from the chat, the chat returns', () => {
    for (const fromChat of [false, true]) {
      const id = fresh();
      const root = `root-${id}`;
      const hook = renderHook(({ open, rounds }) => {
        const [chatOpen, setChatOpen] = useState(false);
        const panel = useRoundPanel({ panelKey: `call-${id}`, isDesktop: true, chatOpen, setChatOpen });
        panel.ownRoot.current = open;
        useDesktopRoundEnd(true, open, rounds, ME, { beforeRound: panel.beforeRound, setChatOpen, setActiveThreadId: panel.setActiveThreadId, shownRoot: panel.activeThreadId });
        return { chatOpen, panel };
      }, { initialProps: { open: root as string | null, rounds: [req(id, 'pending')] } });
      act(() => hook.result.current.panel.openRoundPanel(root, 'pending'));
      act(() => hook.result.current.panel.closeSheet()); // Hide
      if (fromChat) act(() => hook.result.current.panel.showChat());
      act(() => hook.result.current.panel.openThreadInCall(root)); // "Back to round", or the bar in the chat
      expect(hook.result.current.chatOpen).toBe(true);
      hook.rerender({ open: null, rounds: [req(id, 'declined')] });
      expect(hook.result.current.panel.activeThreadId).toBeNull();
      expect(hook.result.current.chatOpen).toBe(fromChat);
      hook.unmount();
    }
  });

  it('with another thread in front, Your Mirror in front, or the panel closed: nothing moves', () => {
    for (const [shown, mirror] of [['root-other', false], [null, false]] as const) {
      const { panel } = end(false, shown, mirror);
      expect(panel.setActiveThreadId).not.toHaveBeenCalled();
      expect(panel.setChatOpen).not.toHaveBeenCalled();
    }
    // Your Mirror in front with the request's thread behind it: the thread goes, the panel stays open on the Mirror.
    const id = fresh();
    const panel = { beforeRound: { current: true as boolean | null }, setChatOpen: vi.fn(), setActiveThreadId: vi.fn(), shownRoot: `root-${id}`, mirrorInFront: true };
    const hook = renderHook(({ open, rounds }) => useDesktopRoundEnd(true, open, rounds, ME, panel), { initialProps: { open: `root-${id}` as string | null, rounds: [req(id, 'pending')] } });
    hook.rerender({ open: null, rounds: [req(id, 'declined')] });
    expect(panel.setChatOpen).not.toHaveBeenCalled();
  });

  it('a round that had started still stays when the other person ends it (D74): the panel is not touched', () => {
    const id = fresh();
    const panel = { beforeRound: { current: false as boolean | null }, setChatOpen: vi.fn(), setActiveThreadId: vi.fn(), shownRoot: `root-${id}`, mirrorInFront: false };
    const hook = renderHook(({ open, rounds }) => useDesktopRoundEnd(true, open, rounds, ME, panel), { initialProps: { open: `root-${id}` as string | null, rounds: [req(id, 'active')] } });
    hook.rerender({ open: null, rounds: [req(id, 'ended', { endedBy: THEM })] });
    expect(panel.setActiveThreadId).not.toHaveBeenCalled();
    expect(panel.setChatOpen).not.toHaveBeenCalled();
  });
});

describe('D81: a phone\'s sheet', () => {
  type P = Parameters<typeof usePhoneRoundOver>[0];
  const run = (rounds: ListeningRound[], ownRoot: string | null, inView: boolean) => renderHook((p: P) => usePhoneRoundOver(p), { initialProps: { inView, ownRoot, rounds, userId: ME } as P });

  it('a declined request on screen is not kept; the other person ending the round is', () => {
    const id = fresh();
    const root = `root-${id}`;
    const declined = run([req(id, 'pending')], root, true);
    declined.rerender({ inView: false, ownRoot: null, rounds: [req(id, 'declined')], userId: ME });
    expect(declined.result.current).toBeNull();
    const id2 = fresh();
    const ended = run([req(id2, 'active')], `root-${id2}`, true);
    ended.rerender({ inView: false, ownRoot: null, rounds: [req(id2, 'ended', { endedBy: THEM })], userId: ME });
    expect(ended.result.current?.round.status).toBe('ended');
  });
});
