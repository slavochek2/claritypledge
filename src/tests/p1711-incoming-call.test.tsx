/**
 * P1711 D21: the incoming call card. Accept and Decline call the flow; Accept reads "End and accept" while this tab is
 * already in a call; an iPhone or iPad gets a notice with Dismiss; a refused accept shows a short note.
 */
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { Incoming } from '@/app/contexts/use-direct-call-flow';

// Review round 5e (Gemini 4, GLM 3): `offline` stands in for the offline strip, which moves the small cards down.
// Review round 93 (Codex 3): `perm` lets a test give the browser a permission it could still be asked for.
const h = vi.hoisted(() => ({ ctx: { value: null as unknown }, offline: { value: false }, perm: { value: 'granted' } }));
vi.mock('@/app/contexts/offline-status-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/offline-status-context')>()),
  useOfflineStripShown: () => h.offline.value,
}));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => h.perm.value, askNotifications: vi.fn() }));

import { IncomingCall } from '@/app/components/calls/IncomingCall';
import { markCallsUsed, resetBannerMemory } from '@/app/pages/chat/call/call-notify-banner-state';
import { CALL_SCREEN_COPY, INCOMING_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

/** An app dialog left open while a call rings in (D21: the card stays pressable and the dialog stays open). */
function OpenDialogAndCard() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" data-testid="outside">outside</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Edit</DialogTitle>
          <button type="button" data-testid="inside">inside</button>
        </DialogContent>
      </Dialog>
      <IncomingCall />
    </>
  );
}

const incoming = (over: Partial<Incoming> = {}): Incoming => ({
  callId: 'call1', conversationId: 'c1', video: false, callerName: 'Alex', callerAvatarUrl: null,
  noticeOnly: false, answering: false, micBlocked: false, ...over,
});
const show = (ctx: CallContextValue) => {
  h.ctx.value = ctx;
  return render(<IncomingCall />);
};

beforeEach(() => {
  h.ctx.value = null;
  h.offline.value = false;
  h.perm.value = 'granted'; // Round 96 (Gemini 4): reset with the others, so no test inherits another's permission.
});

// Review round 1 (Codex 4): an open modal turns pointer events off outside itself, closes on an outside press, and
// pulls focus back. A press or focus on the card must not count as outside.
describe('P1711 IncomingCall over an open dialog', () => {
  it('a press on Accept reaches it and the dialog stays open; focus can sit on Accept', async () => {
    const direct = fakeDirect({ incoming: incoming() });
    h.ctx.value = fakeCtx({ direct });
    render(<OpenDialogAndCard />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); // the dialog arms its outside-press listener on a timer
    const accept = screen.getByTestId('incoming-accept');
    fireEvent.pointerDown(accept);
    fireEvent.click(accept);
    expect(direct.accept).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('inside')).not.toBeNull();
    act(() => accept.focus());
    expect(document.activeElement).toBe(accept);
  });
  it('control: a press elsewhere outside the dialog closes it, and focus outside is pulled back', async () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming() }) });
    render(<OpenDialogAndCard />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    act(() => screen.getByTestId('outside').focus());
    expect(document.activeElement).not.toBe(screen.getByTestId('outside'));
    fireEvent.pointerDown(screen.getByTestId('outside'));
    expect(screen.queryByTestId('inside')).toBeNull();
  });
});

describe('P1711 IncomingCall', () => {
  it('nothing outside the provider, and nothing when no call rings', () => {
    render(<IncomingCall />);
    show(fakeCtx());
    expect(screen.queryByTestId('incoming-call')).toBeNull();
    expect(screen.queryByTestId('incoming-call-closed')).toBeNull();
  });
  it('shows the caller and the audio line; Accept and Decline call the flow', () => {
    const direct = fakeDirect({ incoming: incoming() });
    show(fakeCtx({ direct }));
    expect(screen.getByTestId('incoming-call').getAttribute('aria-label')).toBe(INCOMING_COPY.label('Alex'));
    expect(screen.getByText('Alex')).toBeTruthy();
    expect(screen.getByText(INCOMING_COPY.audio)).toBeTruthy();
    expect(screen.getByTestId('incoming-accept').getAttribute('aria-label')).toBe(INCOMING_COPY.accept);
    // New (review round 20, Codex 5): Accept and Decline always show their labels, so they carry no tooltip.
    expect(screen.getByTestId('incoming-accept').getAttribute('title')).toBeNull();
    expect(screen.getByTestId('incoming-decline').getAttribute('title')).toBeNull();
    fireEvent.click(screen.getByTestId('incoming-accept'));
    expect(direct.accept).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('incoming-decline'));
    expect(direct.decline).toHaveBeenCalledTimes(1);
  });
  it('a video call says so', () => {
    show(fakeCtx({ direct: fakeDirect({ incoming: incoming({ video: true }) }) }));
    expect(screen.getByText(INCOMING_COPY.video)).toBeTruthy();
  });
  // New (review round 93, Codex 3): the notification offer moved to the chats list. Here the browser could still be
  // asked and this person has been in a call, so the offer would show if the card still carried it.
  it('the ringing card carries no notification offer, even where the browser could still be asked', () => {
    // Round 94 (Gemini 1, Codex 1): the stored call history is put back after, so later tests start with their own.
    // Round 95 (Gemini 3): the permission is set inside `try`, so `finally` always restores it.
    const used = localStorage.getItem('cp.calls.used');
    try {
      h.perm.value = 'default';
      markCallsUsed();
      show(fakeCtx({ direct: fakeDirect({ incoming: incoming() }) }));
      expect(screen.getByTestId('incoming-call')).toBeTruthy();
      expect(screen.queryByTestId('call-notify-offer')).toBeNull();
      expect(screen.queryByText(CALL_SCREEN_COPY.notifyOffer)).toBeNull();
    } finally {
      h.perm.value = 'granted';
      if (used === null) localStorage.removeItem('cp.calls.used');
      else localStorage.setItem('cp.calls.used', used);
      resetBannerMemory();
    }
  });
  it('already in a call, Accept reads "End and accept"', () => {
    show(fakeCtx({ call: fakeCall({ status: 'in-call' }), direct: fakeDirect({ incoming: incoming() }) }));
    expect(screen.getByTestId('incoming-accept').getAttribute('aria-label')).toBe(INCOMING_COPY.endAndAccept);
  });
  it('ringing out from this tab counts as busy too', () => {
    const outgoing = { conversationId: 'c2', video: false, callId: 'call9', phase: 'ringing' as const, refusal: null };
    show(fakeCtx({ direct: fakeDirect({ incoming: incoming(), outgoing }) }));
    expect(screen.getByTestId('incoming-accept').getAttribute('aria-label')).toBe(INCOMING_COPY.endAndAccept);
  });
  it('a refused microphone shows the help line and keeps the card', () => {
    show(fakeCtx({ direct: fakeDirect({ incoming: incoming({ micBlocked: true }) }) }));
    expect(screen.getByText(INCOMING_COPY.micBlocked)).toBeTruthy();
    expect(screen.getByTestId('incoming-accept')).toBeTruthy();
  });
  it('noticeOnly (iPhone, iPad): the notice with Dismiss, and no Accept', () => {
    const direct = fakeDirect({ incoming: incoming({ noticeOnly: true }) });
    show(fakeCtx({ direct }));
    expect(screen.getByTestId('incoming-call-notice').textContent).toContain(INCOMING_COPY.iosNotice('Alex'));
    expect(screen.queryByTestId('incoming-accept')).toBeNull();
    fireEvent.click(screen.getByText(INCOMING_COPY.dismiss));
    expect(direct.dismissIncoming).toHaveBeenCalledTimes(1);
  });
  it('incomingClosed shows the short note: ended, or answered elsewhere', () => {
    const a = show(fakeCtx({ direct: fakeDirect({ incomingClosed: 'ended' }) }));
    expect(screen.getByTestId('incoming-call-closed').textContent).toBe(INCOMING_COPY.ended);
    a.unmount();
    show(fakeCtx({ direct: fakeDirect({ incomingClosed: 'elsewhere' }) }));
    expect(screen.getByTestId('incoming-call-closed').textContent).toBe(INCOMING_COPY.elsewhere);
  });
  it('a ringing call wins over a closed note', () => {
    show(fakeCtx({ direct: fakeDirect({ incoming: incoming(), incomingClosed: 'ended' }) }));
    expect(screen.queryByTestId('incoming-call-closed')).toBeNull();
    expect(screen.getByTestId('incoming-call')).toBeTruthy();
  });
});

// Added after the review of round 5d (Gemini 2): the card is a modal alertdialog drawn over the page and the call screen,
// so Tab and Shift+Tab stay inside it instead of leaving for the page or the screen behind it.
describe('P1711 IncomingCall keeps keyboard focus inside the card (review round 5d)', () => {
  const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab', shiftKey });
  function PageAndCard() {
    return (
      <>
        <button type="button" data-testid="page">page</button>
        <IncomingCall />
      </>
    );
  }

  it('Tab from Accept (the last control) goes to Decline, and Shift+Tab from Decline to Accept', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming() }) });
    render(<PageAndCard />);
    act(() => screen.getByTestId('incoming-accept').focus());
    expect(tab()).toBe(false); // prevented
    expect(document.activeElement).toBe(screen.getByTestId('incoming-decline'));
    expect(tab(true)).toBe(false);
    expect(document.activeElement).toBe(screen.getByTestId('incoming-accept'));
  });

  it('a Tab with focus on the page behind goes into the card', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming() }) });
    render(<PageAndCard />);
    act(() => screen.getByTestId('page').focus());
    expect(tab()).toBe(false);
    expect(document.activeElement).toBe(screen.getByTestId('incoming-decline'));
  });

  it('control: Tab from Decline to Accept is left to the browser', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming() }) });
    render(<PageAndCard />);
    act(() => screen.getByTestId('incoming-decline').focus());
    expect(tab()).toBe(true); // not prevented
  });
});

describe('P1711 the small cards start below the status bar and the offline strip (review round 5e, Gemini 4, GLM 3)', () => {
  const SAFE_TOP = 'top-[max(1rem,env(safe-area-inset-top))]';
  const STRIP_TOP = 'top-[calc(2.75rem+env(safe-area-inset-top))]';
  const plainTop4 = /(^|\s)top-4(\s|$)/;
  it('the iPhone notice and the closed note start below the status bar of a home-screen web app', () => {
    const v = show(fakeCtx({ direct: fakeDirect({ incoming: incoming({ noticeOnly: true }) }) }));
    expect(screen.getByTestId('incoming-call-notice').className).toContain(SAFE_TOP);
    expect(screen.getByTestId('incoming-call-notice').className).not.toMatch(plainTop4);
    v.unmount();
    show(fakeCtx({ direct: fakeDirect({ incoming: null, incomingClosed: 'ended' }) }));
    expect(screen.getByTestId('incoming-call-closed').className).toContain(SAFE_TOP);
    expect(screen.getByTestId('incoming-call-closed').className).not.toMatch(plainTop4);
  });
  it('offline, the notice, the closed note and the desktop card start below the strip', () => {
    h.offline.value = true;
    const a = show(fakeCtx({ direct: fakeDirect({ incoming: incoming({ noticeOnly: true }) }) }));
    expect(screen.getByTestId('incoming-call-notice').className).toContain(STRIP_TOP);
    a.unmount();
    const b = show(fakeCtx({ direct: fakeDirect({ incoming: null, incomingClosed: 'ended' }) }));
    expect(screen.getByTestId('incoming-call-closed').className).toContain(STRIP_TOP);
    b.unmount();
    show(fakeCtx({ direct: fakeDirect({ incoming: incoming() }) }));
    expect(screen.getByTestId('incoming-call').className).toContain(`lg:${STRIP_TOP}`);
    expect(screen.getByTestId('incoming-call').className).not.toContain('lg:top-4');
  });
  it('control: online on desktop, the card keeps its place near the top', () => {
    show(fakeCtx({ direct: fakeDirect({ incoming: incoming() }) }));
    expect(screen.getByTestId('incoming-call').className).toContain('lg:top-4');
  });
});

describe('P1711 the card closing gives focus back to where it was (review round 5e, GLM 1)', () => {
  function PageAndCard() {
    return (
      <>
        <button type="button" data-testid="page">page</button>
        <IncomingCall />
      </>
    );
  }
  it('with no call screen open, focus goes back to the page control, not the page body', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: null }) });
    const view = render(<PageAndCard />);
    act(() => screen.getByTestId('page').focus());
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming() }) });
    view.rerender(<PageAndCard />);
    expect(document.activeElement).toBe(screen.getByTestId('incoming-accept'));
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: null }) });
    view.rerender(<PageAndCard />);
    expect(document.activeElement).toBe(screen.getByTestId('page'));
  });
});

// Review round 5f (Gemini NF3, Opus F5): the same card showing a new call kept focus on the last call's Decline, so the next
// Enter declined a call the person had not seen yet.
// Title changed in review round 5j (Gemini F8): it still said "starts on Accept" after round 5h moved focus to the card;
// title only, no assertion changed.
describe('P1711 a new call in the same card moves focus to the card itself (review rounds 5f and 5h)', () => {
  function PageAndCard() {
    return (
      <>
        <button type="button" data-testid="page">page</button>
        <IncomingCall />
      </>
    );
  }
  // Changed in review round 5h (Opus N6, Codex, GLM 4): this test used to expect Accept. A held or repeated Enter on the
  // last call's Decline then answered the new call unseen, so focus now goes to the card itself (neither button). The
  // round-5f point still holds: focus leaves the last call's Decline. A first card still starts on Accept (tests above).
  it('focus on the last call\'s Decline moves to the card itself for the new call, on neither button', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming() }) });
    const view = render(<PageAndCard />);
    act(() => screen.getByTestId('incoming-decline').focus());
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming({ callId: 'call2', callerName: 'Sam' }) }) });
    view.rerender(<PageAndCard />);
    expect(document.activeElement).toBe(screen.getByTestId('incoming-call'));
  });
  it('control: the same call re-rendering leaves focus on Decline', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming() }) });
    const view = render(<PageAndCard />);
    act(() => screen.getByTestId('incoming-decline').focus());
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming({ answering: true }) }) });
    view.rerender(<PageAndCard />);
    expect(document.activeElement).toBe(screen.getByTestId('incoming-decline'));
  });
  it('focus on a page control outside the card stays there when the call changes', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming() }) });
    const view = render(<PageAndCard />);
    act(() => screen.getByTestId('page').focus());
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming({ callId: 'call2' }) }) });
    view.rerender(<PageAndCard />);
    expect(document.activeElement).toBe(screen.getByTestId('page'));
  });
});

// New (review round 5, Codex 8): Accept while the answer is on its way does nothing on a second press.
describe('P1711 Accept while answering', () => {
  it('a press while answering does nothing; control: before answering, a press accepts', () => {
    const busy = fakeDirect({ incoming: incoming({ answering: true }) });
    const view = show(fakeCtx({ direct: busy }));
    fireEvent.click(screen.getByTestId('incoming-accept'));
    expect(busy.accept).not.toHaveBeenCalled();
    view.unmount();
    const ready = fakeDirect({ incoming: incoming() });
    show(fakeCtx({ direct: ready }));
    fireEvent.click(screen.getByTestId('incoming-accept'));
    expect(ready.accept).toHaveBeenCalledTimes(1);
  });
});

// Review round 5g (Opus N6): a call that rang in while the person was typing took focus onto Accept, so an Enter meant for
// the message a moment late answered the call.
describe('P1711 a call that rings in while the person is typing (review round 5g, Opus N6)', () => {
  function FieldAndCard() {
    return (
      <>
        <textarea data-testid="field" />
        <IncomingCall />
      </>
    );
  }
  it('the card holds focus itself, not Accept, and gives it back to the field when it closes', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: null }) });
    const view = render(<FieldAndCard />);
    act(() => screen.getByTestId('field').focus());
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming() }) });
    view.rerender(<FieldAndCard />);
    expect(document.activeElement).toBe(screen.getByTestId('incoming-call'));
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: null }) });
    view.rerender(<FieldAndCard />);
    expect(document.activeElement).toBe(screen.getByTestId('field'));
  });
  it('control: Tab from the card still reaches Accept and Decline', () => {
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: null }) });
    const view = render(<FieldAndCard />);
    act(() => screen.getByTestId('field').focus());
    h.ctx.value = fakeCtx({ direct: fakeDirect({ incoming: incoming() }) });
    view.rerender(<FieldAndCard />);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab' });
    expect([screen.getByTestId('incoming-decline'), screen.getByTestId('incoming-accept')]).toContain(document.activeElement);
  });
});

// Review round 5f (Gemini 4 partial, Codex): the phone's full-screen card is drawn under the status bar and the notch of a
// home-screen web app, so its top keeps clear of them as its bottom already did.
describe('P1711 the phone card keeps clear of the status bar (review round 5f)', () => {
  it('the full-screen card pads its top by the safe area', () => {
    show(fakeCtx({ direct: fakeDirect({ incoming: incoming() }) }));
    expect(screen.getByTestId('incoming-call').className).toContain('pt-[max(2rem,env(safe-area-inset-top))]');
  });
});
