/**
 * P1918 D1 to D4, D6: the call's buttons at every moment of a call.
 * - a phone (under 1024 px): one dock, no words, no device arrows; while ringing Mute, Camera, More, Cancel, where More
 *   opens the device lists in its own popover and goes with the ringing row;
 * - a desktop: the tray with words and arrows, while ringing too, and no More there;
 * - the buttons' size comes from the window's width only, the same class while ringing and in the call;
 * - a lost microphone leaves no empty place in a phone's dock.
 * The connected sound has its own file (p1918-connected-sound.test.tsx).
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { Outgoing } from '@/app/contexts/use-direct-call-flow';
import type { CallTile } from '@/lib/calls/use-call';

import { screenModel } from '@/app/components/calls/call-screen-model';
import { CallControls } from '@/app/components/calls/CallControls';
import { CallStage } from '@/app/components/calls/CallStage';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' } } as unknown as ChatSummary;
const NOW = Date.parse('2026-12-25T08:00:00.000Z');
const ringing: Outgoing = { conversationId: 'c1', video: false, callId: 'call-1', phase: 'ringing', refusal: null };
const tile = (isLocal: boolean): CallTile => ({ identity: isLocal ? 'me' : 'them', name: isLocal ? 'Me' : 'Alex', isLocal, isSpeaking: false, muted: false, video: null }) as unknown as CallTile;
const SIZE = ['h-12', 'w-12', 'sm:h-14', 'sm:w-14', 'max-[359px]:h-11', 'max-[359px]:w-11'];

function show(ctx: ReturnType<typeof fakeCtx>, isDesktop: boolean) {
  const model = screenModel(ctx, [dm], NOW)!;
  const onMore = vi.fn();
  const view = render(<CallControls model={model} ctx={ctx} chatOpen={false} chatDot={false} onChat={vi.fn()} onEnd={vi.fn()} isDesktop={isDesktop} moreOpen={false} onMore={onMore} />);
  return { model, onMore, ...view };
}

const ringingCtx = () => fakeCtx({ screenOpen: true, direct: fakeDirect({ outgoing: ringing }) });
const inCallCtx = (over: Parameters<typeof fakeCall>[0] = {}) =>
  fakeCtx({ screenOpen: true, conversationId: 'c1', call: fakeCall({ status: 'in-call', tiles: [tile(true), tile(false)], ...over }) });

afterEach(cleanup);

describe('P1918 a phone while it rings', () => {
  it('four buttons in one dock, in order, with no words under them', () => {
    const { model } = show(ringingCtx(), false);
    expect(model.mode).toBe('ringing');
    const dock = screen.getByTestId('call-dock');
    expect([...dock.querySelectorAll('button')].map((b) => b.getAttribute('data-testid'))).toEqual(['call-mute', 'call-camera', 'device-menu-all', 'call-cancel']);
    expect(dock.textContent).toBe('');
  });
  it('every button keeps its name and its tooltip', () => {
    show(ringingCtx(), false);
    for (const b of screen.getByTestId('call-dock').querySelectorAll('button')) {
      expect(b.getAttribute('aria-label')).toBeTruthy();
      expect(b.getAttribute('title')).toBe(b.getAttribute('aria-label'));
    }
  });
  it('all four are the size of the call\'s buttons, and no device arrow is drawn', () => {
    show(ringingCtx(), false);
    for (const b of screen.getByTestId('call-dock').querySelectorAll('button')) {
      for (const c of SIZE) expect(b.className.split(' ')).toContain(c);
    }
    expect(screen.queryByTestId('device-pill-mic')).toBeNull();
    expect(screen.queryByTestId('device-menu-mic')).toBeNull();
  });
  it('More opens the device lists in its own popover, not the call\'s More sheet, and goes when ringing ends', () => {
    const ctx = ringingCtx();
    const { onMore, rerender } = show(ctx, false);
    const more = screen.getByTestId('device-menu-all');
    expect(more.getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(more);
    expect(screen.getByTestId('device-menu')).toBeTruthy();
    expect(onMore).not.toHaveBeenCalled();
    // The call is answered: the ringing row is replaced, and nothing is left open.
    const answered = inCallCtx();
    const model = screenModel(answered, [dm], NOW)!;
    rerender(<CallControls model={model} ctx={answered} chatOpen={false} chatDot={false} onChat={vi.fn()} onEnd={vi.fn()} isDesktop={false} moreOpen={false} onMore={onMore} />);
    expect(screen.queryByTestId('device-menu')).toBeNull();
    expect(screen.queryByTestId('device-menu-all')).toBeNull();
    expect(onMore).not.toHaveBeenCalled();
  });
});

describe('P1918 a phone in the call', () => {
  it('five buttons in the same dock, the same size, with no words', () => {
    const { model } = show(inCallCtx(), false);
    expect(model.mode).toBe('direct');
    const dock = screen.getByTestId('call-dock');
    const buttons = [...dock.querySelectorAll('button')];
    expect(buttons.map((b) => b.getAttribute('data-testid'))).toEqual(['chat-call-mute', 'chat-call-camera', 'call-chat', 'call-more', 'chat-call-leave']);
    for (const b of buttons) for (const c of SIZE) expect(b.className.split(' ')).toContain(c);
    expect(dock.textContent).toBe('');
    expect(screen.getByTestId('call-controls-bar').contains(dock)).toBe(true);
  });
  it('Leave keeps its mark for the off-screen detector', () => {
    show(inCallCtx(), false);
    expect(screen.getByTestId('chat-call-leave').getAttribute('data-primary-action')).toBe('leave');
  });
  it('a lost microphone: Mute is gone and nothing stands in its place', () => {
    show(inCallCtx({ micLost: true }), false);
    const dock = screen.getByTestId('call-dock');
    expect(screen.queryByTestId('chat-call-mute')).toBeNull();
    expect(dock.children).toHaveLength(4);
    expect(dock.firstElementChild?.querySelector('[data-testid="chat-call-camera"]')).toBeTruthy();
  });
  it('unread messages stay on Chat', () => {
    const ctx = inCallCtx();
    const model = { ...screenModel(ctx, [{ ...dm, unreadCount: 3 } as ChatSummary], NOW)! };
    render(<CallControls model={model} ctx={ctx} chatOpen={false} chatDot onChat={vi.fn()} onEnd={vi.fn()} isDesktop={false} moreOpen={false} onMore={vi.fn()} />);
    expect(screen.getByTestId('round-button-count').textContent).toBe('3');
  });
});

describe('P1918 a desktop', () => {
  it('while it rings: the tray, Mute and Camera with their arrows, Cancel, the call\'s short words, and no More', () => {
    show(ringingCtx(), true);
    expect(screen.queryByTestId('call-dock')).toBeNull();
    const tray = screen.getByTestId('call-ringing-bar');
    expect(tray.className).toContain('rounded-3xl');
    expect(screen.getByTestId('device-menu-mic')).toBeTruthy();
    expect(screen.getByTestId('device-menu-cam')).toBeTruthy();
    expect(screen.queryByTestId('device-menu-all')).toBeNull();
    expect(tray.textContent).toBe(`Mute${CALL_SCREEN_COPY.camera}${CALL_SCREEN_COPY.cancel}`);
  });
  it('in the call: the tray with a word under each button', () => {
    show(inCallCtx(), true);
    const tray = screen.getByTestId('call-controls-bar');
    expect(tray.className).toContain('rounded-3xl');
    expect(tray.textContent).toContain(CALL_SCREEN_COPY.chat);
    // Changed (P1920 D1): this is a one-on-one call, whose red button reads End call; every other call's reads Leave.
    expect(tray.textContent).toContain(CALL_SCREEN_COPY.endCall);
  });
  it('while the call joins: the arrows keep their place, so the tray is as wide as before and after', () => {
    show(fakeCtx({ screenOpen: true, conversationId: 'c1', call: fakeCall({ status: 'joining' }) }), true);
    expect(screen.getByTestId('device-arrow-place-mic')).toBeTruthy();
    expect(screen.getByTestId('device-arrow-place-cam')).toBeTruthy();
    expect(screen.queryByTestId('device-menu-mic')).toBeNull();
  });
});

describe('P1918 the rings around the picture', () => {
  const stage = (ctx: ReturnType<typeof fakeCtx>, preview: MediaStream | null = null) => {
    const model = screenModel(ctx, [dm], NOW)!;
    render(<CallStage model={model} call={ctx.call} preview={preview} onOk={vi.fn()} isDesktopOverride={false} />);
    return model;
  };
  it('while it rings with the camera off: three rings, hidden from screen readers', () => {
    stage(ringingCtx());
    const rings = screen.getByTestId('call-rings');
    expect(rings.getAttribute('aria-hidden')).toBe('true');
    expect(rings.children).toHaveLength(3);
  });
  it('not once the call is answered', () => {
    const model = stage(fakeCtx({ screenOpen: true, conversationId: 'c1', call: fakeCall({ status: 'joining' }) }));
    expect(model.mode).toBe('connecting');
    expect(screen.queryByTestId('call-rings')).toBeNull();
  });
});

// Review round 2 (Opus 1 to 3): only what was not on screen before fades in, and once.
describe('P1918 D6: what arrives fades in, what was there does not', () => {
  const animate = vi.fn();
  beforeEach(() => { animate.mockReset(); HTMLElement.prototype.animate = animate; });
  afterEach(() => { delete (HTMLElement.prototype as Partial<HTMLElement>).animate; });
  const stageOf = (ctx: ReturnType<typeof fakeCtx>) => <CallStage model={screenModel(ctx, [dm], NOW)!} call={ctx.call} preview={null} onOk={vi.fn()} isDesktopOverride={false} />;
  const joining = () => fakeCtx({ screenOpen: true, conversationId: 'c1', call: fakeCall({ status: 'joining' }) });
  const controls = (ctx: ReturnType<typeof fakeCtx>) => <CallControls model={screenModel(ctx, [dm], NOW)!} ctx={ctx} chatOpen={false} chatDot={false} onChat={vi.fn()} onEnd={vi.fn()} isDesktop={false} moreOpen={false} onMore={vi.fn()} />;

  it('the other person\'s picture stays the same element from ringing to "Connecting…" and to an outcome', () => {
    const { rerender } = render(stageOf(ringingCtx()));
    const portrait = screen.getByTestId('call-portrait');
    expect(portrait.className).toContain('call-fade-in');
    rerender(stageOf(joining()));
    expect(screen.getByTestId('call-portrait')).toBe(portrait);
    rerender(stageOf(fakeCtx({ screenOpen: true, direct: fakeDirect({ outgoing: { ...ringing, phase: 'declined' } }) })));
    expect(screen.getByTestId('call-portrait')).toBe(portrait);
  });
  it('in a call without the game it does not fade again', () => {
    const { rerender } = render(stageOf(joining()));
    rerender(stageOf(inCallCtx()));
    expect(screen.getByTestId('call-portrait').className).not.toContain('call-fade-in');
  });
  it('Chat fades in once when the ringing row becomes the call\'s, and not again', () => {
    const { rerender } = render(controls(ringingCtx()));
    expect(animate).not.toHaveBeenCalled();
    rerender(controls(joining()));
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.instances[0]).toBe(screen.getByTestId('call-chat').closest('[data-testid="call-dock"] > div'));
    expect(animate.mock.calls[0][1]).toEqual({ duration: 200, easing: 'ease-out' });
    rerender(controls(inCallCtx()));
    expect(animate).toHaveBeenCalledTimes(1);
  });
  it('nothing fades on a call opened again from its strip', () => {
    render(controls(inCallCtx()));
    const { container } = render(stageOf(inCallCtx()));
    expect(animate).not.toHaveBeenCalled();
    expect(container.querySelector('.call-fade-in')).toBeNull();
  });
});
