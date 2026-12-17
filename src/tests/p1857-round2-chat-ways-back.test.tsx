/**
 * P1857 round 2, D26/D27 (review round 1, Opus): with your own round running on a desktop there is exactly one way back
 * to it. The chat panel's bar shows on Meeting chat and Your Mirror alike, and Your Mirror shows no thread, so it leads
 * back even when the round's thread is open behind it; the line above the tray (`roundAway`) is then not shown as well.
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useCallChat } from '@/app/components/calls/call-chat-panel-props';

type Args = Parameters<typeof useCallChat>[0];

function setup({ activeThreadId, tab, chatOpen = true, covering = false }: { activeThreadId: string | null; tab: 'chat' | 'mirror'; chatOpen?: boolean; covering?: boolean }) {
  const game = {
    round: { rootId: 'm1' },
    activeThreadId,
    openRoundThreadId: 'm1',
    openThreadInCall: vi.fn(),
    showChat: vi.fn(),
    closeSheet: vi.fn(),
    listening: { rounds: [] },
  } as unknown as Args['game'];
  const panels = { covering, uncover: vi.fn() } as unknown as Args['panels'];
  const mirror = { tab, setTab: vi.fn() } as unknown as Args['mirror'];
  return renderHook(() => useCallChat({ game, chatOpen, isDesktop: true, panels, mirror, root: { current: null } })).result.current;
}

describe('one way back to your running round on a desktop (D26, D27)', () => {
  it('Your Mirror open with the round accepted behind it: the panel\'s bar leads back, so the line above the tray does not show', () => {
    expect(setup({ activeThreadId: 'm1', tab: 'mirror' }).roundAway).toBe(false);
  });

  it('Meeting chat open: the bar leads back, no line above the tray', () => {
    expect(setup({ activeThreadId: null, tab: 'chat' }).roundAway).toBe(false);
  });

  it('the round itself in the panel: nothing else leads back', () => {
    expect(setup({ activeThreadId: 'm1', tab: 'chat' }).roundAway).toBe(false);
  });

  it('another thread open in the chat: it has no bar, so the line above the tray leads back', () => {
    expect(setup({ activeThreadId: 'other', tab: 'chat' }).roundAway).toBe(true);
  });

  it('the panel closed: the line above the tray leads back', () => {
    expect(setup({ activeThreadId: null, tab: 'chat', chatOpen: false }).roundAway).toBe(true);
  });

  it('People or Record covering the panel: the line above the tray leads back', () => {
    expect(setup({ activeThreadId: null, tab: 'chat', covering: true }).roundAway).toBe(true);
  });
});
