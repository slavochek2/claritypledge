/**
 * P1965 parts 2 and 3: the one question, shown and answered in the pop-out call window, and named in the Android app's small
 * window. The dialog here is the real one; the window is rendered beside it, as the app does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { CallTile } from '@/lib/calls/call-config';
import type { UseCall } from '@/lib/calls/use-call';

const h = vi.hoisted(() => ({ ctx: { value: null as unknown } }));
vi.mock('@/app/data/chat-calls', () => ({ stillHere: vi.fn(async () => true) }));
vi.mock('@/app/components/calls/alone-signals', () => ({ startAloneSignals: () => () => {} }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => h.ctx.value }));

import { AloneCheckDialog } from '@/app/components/calls/AloneCheckDialog';
import { ALONE_ANSWER_MS, ALONE_ASK_MS } from '@/app/components/calls/alone-clock';
import { AppCallWindow } from '@/app/components/calls/AppCallWindow';
import { FloatingCallView } from '@/app/components/calls/CallFloatingWindow';
import { mirrorStyles } from '@/app/components/calls/use-floating-window';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { __resetStoreAppForTests } from '@/lib/store-app';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const video = () => ({ attach: vi.fn((el: HTMLElement) => el), detach: vi.fn(() => []) });
const tile = (identity: string, over: object = {}) => ({ identity, name: identity, isLocal: false, isSpeaking: false, micMuted: false, video: null, ...over }) as unknown as CallTile;
const me = tile('Me', { isLocal: true, video: video() });
const advance = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

function setup({ stillHere = vi.fn(async (): Promise<boolean> => true), notice = null as string | null, waiting = 0 } = {}) {
  const leave = vi.fn(async () => {});
  const el = (tiles: CallTile[]) => {
    const call = fakeCall({ status: 'in-call', eventMeeting: true, tiles } as Partial<UseCall>);
    return (
      <>
        <AloneCheckDialog call={call} conversationId="c1" onLeave={leave} stillHereOverride={stillHere} />
        <FloatingCallView call={call} onEnd={vi.fn()} shown={tiles.find((t) => !t.isLocal) ?? null} notice={notice} waiting={waiting} onOpenPeople={vi.fn()} />
      </>
    );
  };
  const view = render(el([me]));
  return { leave, stillHere, become: (tiles: CallTile[]) => view.rerender(el(tiles)) };
}
const inWindow = () => screen.queryByTestId('floating-alone-question');
const stayInWindow = () => fireEvent.click(screen.getByTestId('floating-alone-stay'));

describe('P1965 the pop-out window', () => {
  it('shows the question, the time and Stay in place of the empty-call line, with one countdown for both', async () => {
    setup();
    expect(screen.getByText('Waiting for others to join')).toBeTruthy();
    await advance(ALONE_ASK_MS);
    expect(screen.queryByText('Waiting for others to join')).toBeNull();
    expect(inWindow()!.textContent).toContain('Are you still there?');
    expect(screen.getByTestId('floating-alone-time').textContent).toBe('2:00');
    await advance(15_000);
    expect(screen.getByTestId('floating-alone-time').textContent).toBe('1:45');
    expect(screen.getByTestId('alone-check').textContent).toContain('1:45');
  });

  it('also replaces "{name} left the call"', async () => {
    setup({ notice: 'Ann left the call' });
    expect(screen.getByText('Ann left the call')).toBeTruthy();
    await advance(ALONE_ASK_MS);
    expect(screen.queryByText('Ann left the call')).toBeNull();
  });

  it('the own camera picture is not drawn while the question is open, and comes back after it', async () => {
    setup();
    const pictures = () => document.querySelectorAll('video').length;
    expect(pictures()).toBe(1);
    await advance(ALONE_ASK_MS);
    expect(pictures()).toBe(0);
    stayInWindow();
    await advance(0);
    expect(pictures()).toBe(1);
  });

  it('the waiting guests\' chip shows only its number while the question is open', async () => {
    setup({ waiting: 2 });
    const chip = () => screen.getByTestId('meeting-waiting-chip');
    const before = chip().textContent;
    await advance(ALONE_ASK_MS);
    expect(before).not.toBe('2');
    expect(chip().textContent).toBe('2');
    expect(chip().getAttribute('aria-label')).toContain('2 ');
  });

  it('Stay there keeps the person in past 22 minutes and closes the dialog too', async () => {
    const { leave } = setup();
    await advance(ALONE_ASK_MS);
    stayInWindow();
    await advance(0);
    expect(inWindow()).toBeNull();
    expect(screen.queryByTestId('alone-check')).toBeNull();
    await advance(ALONE_ANSWER_MS * 2);
    expect(leave).not.toHaveBeenCalled();
  });

  it('a failed Stay says so in both places and keeps the question; the next one closes it', async () => {
    const stillHere = vi.fn(async (): Promise<boolean> => true);
    setup({ stillHere });
    await advance(ALONE_ASK_MS);
    stillHere.mockRejectedValueOnce(new Error('offline'));
    stayInWindow();
    await advance(0);
    expect(inWindow()!.textContent).toContain('Could not reach the server. Press Stay again.');
    expect(inWindow()!.textContent).not.toContain('Are you still there?');
    expect(screen.getByTestId('alone-check').textContent).toContain('Could not reach the server.');
    stayInWindow();
    await advance(0);
    expect(inWindow()).toBeNull();
  });

  it('Stay pressed in both places at once is one request', async () => {
    const { stillHere } = setup();
    await advance(ALONE_ASK_MS);
    stillHere.mockClear();
    stillHere.mockImplementationOnce(() => new Promise<boolean>(() => {}));
    stayInWindow();
    fireEvent.click(screen.getByTestId('alone-check-stay'));
    expect(stillHere).toHaveBeenCalledTimes(1);
  });

  it('someone joining takes the question away and shows them', async () => {
    const { become } = setup();
    await advance(ALONE_ASK_MS);
    become([me, tile('Ann')]);
    await advance(0);
    expect(inWindow()).toBeNull();
  });
});

describe('P1965 the pop-out keeps no room for a scrollbar', () => {
  it('takes presses while a dialog on the page keeps the page itself from taking them', async () => {
    const to = document.implementation.createHTMLDocument('');
    const stop = mirrorStyles(document, to);
    render(<Dialog open><DialogContent><DialogTitle>Example</DialogTitle></DialogContent></Dialog>);
    await advance(0);
    expect(document.body.style.pointerEvents).toBe('none'); // control: the dialog does this to the page
    expect(to.body.style.pointerEvents).toBe('auto');
    // Read as text, because jsdom drops the priority: the dialog's own style sheet, copied too, may say none.
    expect(to.body.getAttribute('style')).toMatch(/pointer-events:auto!important$/);
    stop();
  });

  it('whatever the page does, so nothing is cut at the window\'s right edge', () => {
    document.documentElement.setAttribute('style', 'color:red;scrollbar-gutter:stable');
    const to = document.implementation.createHTMLDocument('window');
    const stop = mirrorStyles(document, to);
    const style = to.documentElement.getAttribute('style')!;
    stop();
    document.documentElement.removeAttribute('style');
    expect(style).toContain('color:red');
    expect(style.endsWith('scrollbar-gutter:auto;overflow:hidden')).toBe(true);
  });
});

describe('P1965 the Android small window', () => {
  let heard: Map<string, (d: { floating?: boolean }) => void>;
  beforeEach(() => {
    heard = new Map();
    const shell = { setCallFloat: vi.fn(async () => ({ canFloat: true })), addListener: vi.fn(async (e: string, fn: (d: { floating?: boolean }) => void) => { heard.set(e, fn); return { remove: () => {} }; }) };
    (window as unknown as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell: shell } };
    __resetStoreAppForTests();
  });
  afterEach(() => {
    act(() => heard.get('callFloating')?.({ floating: false }));
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    sessionStorage.clear();
    __resetStoreAppForTests();
  });

  it('reads "Are you still there? Tap to return" while the question is open, and has no button', async () => {
    const call = fakeCall({ status: 'in-call', eventMeeting: true, tiles: [me] } as Partial<UseCall>);
    h.ctx.value = fakeCtx({ call });
    render(<><AloneCheckDialog call={call} conversationId="c1" onLeave={vi.fn(async () => {})} stillHereOverride={async () => true} /><AppCallWindow /></>);
    await advance(0);
    act(() => heard.get('callFloating')!({ floating: true }));
    const line = () => screen.getByTestId('app-call-window-alone');
    expect(line().textContent).toBe('Waiting for others to join');
    await advance(ALONE_ASK_MS);
    expect(line().textContent).toBe('Are you still there? Tap to return');
    expect(screen.getByTestId('app-call-window').querySelector('button')).toBeNull();
  });
});
