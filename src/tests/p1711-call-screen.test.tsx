/**
 * P1711 D24: the call screen. It fills the window only while `screenOpen`, Escape and any route change minimise it, and the
 * connected direct call's controls are Mute, Camera, Chat and End call. The call context is a fake (helpers/p1711-call-fakes);
 * the chat state, the media query and the notification offer are stand-ins; no engine, no devices.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Link, MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';

// `fail` (new, review round 21, Codex 3): the lazily loaded chat parts throw, as a chunk that failed to download does.
// `hang` and `sentry` (new, review round 22, Codex 4, Gemini 5 and 6): the chat pane never arrives; what Sentry is told.
// `failMessage` (new, review round 24): what the failed part throws, so a stale-deploy download failure can be told apart.
const h = vi.hoisted(() => ({
  ctx: { value: null as unknown }, desktop: { value: false }, offline: { value: false }, fail: { value: false },
  hang: { value: false }, sentry: vi.fn(), failMessage: { value: 'chunk failed' }, mounts: [] as string[],
}));
// `mounts` (new, review round 25, Codex 2): each chat the Transcribe action was started for, in order.
vi.mock('@sentry/react', async (importActual) => ({
  ...(await importActual<typeof import('@sentry/react')>()),
  captureException: h.sentry,
}));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => h.desktop.value,
}));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => 'granted', askNotifications: vi.fn() }));
// New (review round 20, Codex 5): a stand-in for the chat, so the wide screen's chat panel can open in this file.
// Test changed, review round 60 (Codex 3): the stand-in says whether it sits in a narrow column, so the call screen's
// wiring of the chat panel as one is checked (the point card's buttons read it there).
vi.mock('@/app/pages/chat/ConversationPane', async () => {
  const { useContext } = await import('react');
  const { NarrowColumn } = await import('@/app/components/shared/presentational/narrow-column');
  return {
    ConversationPane: () => {
      const narrow = useContext(NarrowColumn);
      if (h.fail.value) throw new Error(h.failMessage.value);
      if (h.hang.value) throw new Promise(() => {}); // suspends for good, as a download that never finishes
      return <div data-testid="conversation-stand-in" data-narrow={String(narrow)} />;
    },
  };
});
// The chat's Transcribe action needs a signed-in person, which this file has none of; its own tests are p1711-founder-1126.
vi.mock('@/app/pages/chat/ChatTranscribe', async () => {
  const { useState } = await import('react');
  return {
    ChatTranscribeAction: ({ chat }: { chat: ChatSummary }) => {
      useState(() => h.mounts.push(chat.conversationId)); // once per instance: its state, the explanation box included
      if (h.fail.value) throw new Error(h.failMessage.value);
      return null;
    },
  };
});
// Review round 5d (Opus N2): whether the offline strip shows at the top of the page.
vi.mock('@/app/contexts/offline-status-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/offline-status-context')>()),
  useOfflineStripShown: () => h.offline.value,
}));

import { CallScreen } from '@/app/components/calls/CallScreen';
import { RoundButton } from '@/app/components/calls/RoundButton';
import { EndRoundQuestion } from '@/app/pages/chat/call/ListeningEndRound';
import { CallPanelFailed } from '@/app/components/calls/call-part-boundary';
import { forgetCallPartReports } from '@/app/components/calls/call-part-reports';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' }, unreadCount: 0 } as unknown as ChatSummary;
const remote = { identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };
const goToChat = vi.fn();

function tree(chats: ChatSummary[] = [dm]) {
  const chat = { chats, goToChat } as unknown as ChatContextValue;
  return (
    <ChatContext.Provider value={chat}>
      <MemoryRouter initialEntries={['/feed']}>
        <Link to="/elsewhere" data-testid="nav">go</Link>
        <Link to={chatPath('c1')} data-testid="own-chat">own</Link>
        <CallScreen />
      </MemoryRouter>
    </ChatContext.Provider>
  );
}
const connected = (over: Partial<CallContextValue> = {}) =>
  fakeCtx({ conversationId: 'c1', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: [remote] as never }), ...over });
const show = (ctx: CallContextValue) => {
  h.ctx.value = ctx;
  return render(tree());
};

beforeEach(() => {
  h.ctx.value = null;
  h.desktop.value = false;
  h.offline.value = false;
  h.fail.value = false;
  h.hang.value = false;
  h.failMessage.value = 'chunk failed';
  h.mounts.length = 0;
  h.sentry.mockReset();
  forgetCallPartReports(); // review round 33 (Codex 5): each test is a fresh page load for the once-per-part report
  goToChat.mockReset();
});

// Review round 5d (Opus N2): the offline strip is drawn above the screen (z-60 over z-50, so the chat panel's dialogs can
// show above the screen). Offline, the screen starts below the strip, the way the page's nav does, so the strip never covers
// Minimise, the name or the recording bar's Stop. jsdom has no layout: the classes are what can be checked here.
describe('P1711 CallScreen under the offline strip (review round 5d)', () => {
  const STRIP_TOP = 'top-[calc(1.75rem+env(safe-area-inset-top))]';
  it('online, the screen fills the window from the top', () => {
    show(connected());
    const root = screen.getByTestId('call-screen');
    expect(root.className).toContain('top-0');
    expect(root.className).not.toContain(STRIP_TOP);
  });
  it('offline, the screen starts below the strip, and its header does not add the status-bar inset again', () => {
    h.offline.value = true;
    show(connected());
    const root = screen.getByTestId('call-screen');
    expect(root.className).toContain(STRIP_TOP);
    expect(root.className).not.toMatch(/(^|\s)(inset-0|top-0)(\s|$)/);
    // Founder fix: Minimise now sits in a grid cell, so its direct parent is no longer the header. Checked on the
    // header itself, or this line would pass whatever the header does.
    // P1857 D14: every kind of call has the one top bar (call-top-row); that row is the one that must not add the inset again.
    expect(screen.getByTestId('call-minimise').closest('[data-testid="call-top-row"]')!.className).not.toContain('safe-area-inset-top');
  });
});

describe('P1711 CallScreen on a page with no offline strip (review round 5e, Opus R3)', () => {
  it('offline, a band of the strip\'s height covers the top, so no page shows through where no strip is drawn', () => {
    h.offline.value = true;
    show(connected());
    const band = screen.getByTestId('call-screen-band');
    expect(band.className).toContain('bottom-full');
    expect(band.className).toContain('h-[calc(1.75rem+env(safe-area-inset-top))]');
    expect(screen.getByTestId('call-screen').contains(band)).toBe(true);
  });
  it('online, there is no band', () => {
    show(connected());
    expect(screen.queryByTestId('call-screen-band')).toBeNull();
  });
});

describe('P1711 CallScreen', () => {
  it('renders nothing while screenOpen is false, even in a call', () => {
    show(connected({ screenOpen: false }));
    expect(screen.queryByTestId('call-screen')).toBeNull();
  });
  it('renders nothing outside the provider', () => {
    render(tree());
    expect(screen.queryByTestId('call-screen')).toBeNull();
  });
  it('open: the chat name, the mode and the timer line show', () => {
    show(connected());
    const s = screen.getByTestId('call-screen');
    expect(s.getAttribute('data-mode')).toBe('direct');
    expect(screen.getByTestId('call-screen-name').textContent).toBe('Alex');
  });
  it('Escape minimises the screen', () => {
    const ctx = connected();
    show(ctx);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(ctx.setScreenOpen).toHaveBeenCalledWith(false);
  });
  // P1767 review: the question is opened by pulling the strap, so focus is on a call control, outside the panel.
  it('Escape with the end question open answers the question and leaves the call open; the next Escape minimises', () => {
    const ctx = connected();
    show(ctx);
    function Question() {
      const [open, setOpen] = useState(true);
      return open ? <EndRoundQuestion busy={false} onDismiss={() => setOpen(false)} onConfirm={vi.fn()} /> : null;
    }
    render(<Question />);
    const control = within(screen.getByTestId('call-screen')).getByTestId('call-minimise');
    control.focus();
    fireEvent.keyDown(control, { key: 'Escape' });
    expect(screen.queryByTestId('listening-end-confirm')).toBeNull();
    expect(ctx.setScreenOpen).not.toHaveBeenCalledWith(false);
    expect(document.activeElement).toBe(control);
    fireEvent.keyDown(control, { key: 'Escape' });
    expect(ctx.setScreenOpen).toHaveBeenCalledWith(false);
  });
  it('Escape with the incoming card up leaves the screen open under it (review round 5e, Gemini 4)', () => {
    const ctx = connected();
    show(ctx);
    const card = document.createElement('div');
    card.setAttribute('role', 'alertdialog');
    card.setAttribute('aria-modal', 'true');
    document.body.appendChild(card);
    try {
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(ctx.setScreenOpen).not.toHaveBeenCalledWith(false);
    } finally {
      card.remove();
    }
  });
  it('the Minimise button minimises it', () => {
    const ctx = connected();
    show(ctx);
    fireEvent.click(screen.getByTestId('call-minimise'));
    expect(ctx.setScreenOpen).toHaveBeenCalledWith(false);
  });
  it('a route change minimises it (Back on a phone included); a re-render on the same route does not', () => {
    const ctx = connected();
    const view = show(ctx);
    view.rerender(tree());
    expect(ctx.setScreenOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('nav'));
    expect(ctx.setScreenOpen).toHaveBeenCalledWith(false);
  });
  // P1820: an instant meeting opens its chat and its call in one move; the router commits the move after the screen
  // opened, and the screen must stay open over that chat. Any other move, or a later one, still minimises it.
  it("the first move after the screen opens, onto the call's own chat, keeps it open; the next move minimises it", () => {
    const view = show(connected({ screenOpen: false, lastConversationId: 'c1' }));
    const opened = connected({ lastConversationId: 'c1' });
    h.ctx.value = opened;
    view.rerender(tree());
    fireEvent.click(screen.getByTestId('own-chat'));
    expect(opened.setScreenOpen).not.toHaveBeenCalled();
    expect(screen.getByTestId('call-screen')).toBeTruthy();
    fireEvent.click(screen.getByTestId('nav'));
    expect(opened.setScreenOpen).toHaveBeenCalledWith(false);
  });
  it("so does a ring to one person, before any call has been joined; a ring in another chat does not", () => {
    // the last: back to a call, while a refused ring to somebody else still stands
    for (const [ringing, last, kept] of [['c1', null, true], ['c2', null, false], ['c2', 'c1', true]] as const) {
      const direct = fakeDirect({ outgoing: { conversationId: ringing, video: false, callId: null, phase: 'starting', refusal: null } });
      const view = show(connected({ screenOpen: false, conversationId: null, lastConversationId: last }));
      const opened = connected({ conversationId: null, lastConversationId: last, direct });
      h.ctx.value = opened;
      view.rerender(tree());
      fireEvent.click(screen.getByTestId('own-chat'));
      expect((opened.setScreenOpen as ReturnType<typeof vi.fn>).mock.calls.length === 0).toBe(kept);
      view.unmount();
    }
  });
  // P1820 /finish round 1 (Gemini 5, Opus F7): the exemption covers only the move that completes the opening.
  it("a move onto the call's own chat long after the screen opened minimises it", () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const view = show(connected({ screenOpen: false, lastConversationId: 'c1' }));
    const opened = connected({ lastConversationId: 'c1' });
    h.ctx.value = opened;
    view.rerender(tree());
    now.mockReturnValue(1_000_000 + 60_000);
    fireEvent.click(screen.getByTestId('own-chat'));
    expect(opened.setScreenOpen).toHaveBeenCalledWith(false);
    now.mockRestore();
  });
  it("control: a first move somewhere other than the call's own chat still minimises", () => {
    const view = show(connected({ screenOpen: false, lastConversationId: 'c1' }));
    const opened = connected({ lastConversationId: 'c1' });
    h.ctx.value = opened;
    view.rerender(tree());
    fireEvent.click(screen.getByTestId('nav'));
    expect(opened.setScreenOpen).toHaveBeenCalledWith(false);
  });
  // Test changed (P1920 D1): a one-on-one's red button is End call (it ends for both); groups keep Leave.
  it('connected direct call: the controls are Mute, Camera, Chat and End call, and End call leaves', () => {
    const ctx = connected();
    show(ctx);
    for (const id of ['chat-call-mute', 'chat-call-camera', 'call-chat', 'chat-call-leave']) expect(screen.getByTestId(id)).toBeTruthy();
    // P1920 D1: End call in a one-on-one
    expect(screen.getByTestId('chat-call-leave').getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.endCall);
    fireEvent.click(screen.getByTestId('chat-call-leave'));
    expect(ctx.leave).toHaveBeenCalledTimes(1);
  });
  // New (P1920 D1, review round 1, Gemini 4): the other branch: a group call's red button keeps Leave, name and caption.
  // Changed (P1918 D2, on rebase): the word under the button shows on a desktop only, so the caption is read there.
  it('connected group call: the red button is Leave', () => {
    h.desktop.value = true;
    h.ctx.value = connected();
    const group = { conversationId: 'c1', kind: 'group', org: { name: 'Book club' }, unreadCount: 0 } as unknown as ChatSummary;
    render(tree([group]));
    expect(screen.getByTestId('chat-call-leave').getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.leave);
    expect(screen.getByTestId('chat-call-leave').parentElement!.textContent).toBe(CALL_SCREEN_COPY.leave);
  });
  // P1857 D17: the phone's bottom row shows each control's word at every width, so a hidden label no longer needs a tooltip.
  // Each control keeps its full name for screen readers and shows its word under the button.
  // Changed (P1918 D2): the word under each button shows on a desktop only. A phone's dock has no words (it had them
  // since P1857 D17), so there each button carries its name as a tooltip instead.
  it('each in-call control keeps its full name; a desktop shows its word under the button, a phone a tooltip instead', () => {
    const ids = ['chat-call-mute', 'chat-call-camera', 'call-chat', 'call-more', 'chat-call-leave'];
    h.desktop.value = true;
    show(connected());
    for (const id of ids) {
      const b = screen.getByTestId(id);
      expect(b.getAttribute('aria-label'), id).toBeTruthy();
      expect(b.getAttribute('title'), `${id}: its word always shows, so it needs no tooltip`).toBeNull();
      expect(b.parentElement!.textContent, `${id}: a word under the button`).toBeTruthy();
    }
    // P1920 D1: End call in a one-on-one
    expect(screen.getByTestId('chat-call-leave').parentElement!.textContent).toBe(CALL_SCREEN_COPY.endCall);
    expect(screen.getByTestId('call-chat').parentElement!.textContent).toBe(CALL_SCREEN_COPY.chat);
    expect(screen.getByTestId('call-more').parentElement!.textContent).toBe(CALL_SCREEN_COPY.more);
    cleanup();
    h.desktop.value = false;
    show(connected());
    for (const id of ids) {
      const b = screen.getByTestId(id);
      expect(b.getAttribute('aria-label'), id).toBeTruthy();
      expect(b.getAttribute('title'), `${id}: no word shows, so the name is the tooltip`).toBe(b.getAttribute('aria-label'));
      expect(b.parentElement!.textContent, `${id}: no word under the button`).toBe('');
    }
  });
  // New (review round 19, Gemini 2 and 1, Codex 4): the ringing row's controls too, and a dot's meaning in the tooltip.
  it('the ringing controls carry their names as tooltips, and the unread dot is named in the tooltip', () => {
    const direct = fakeDirect({ outgoing: { conversationId: 'c1', video: false, callId: 'call1', phase: 'ringing', refusal: null } });
    show(fakeCtx({ screenOpen: true, direct }));
    expect(screen.getByTestId('call-mute').getAttribute('title')).toBe(ROOM_CALL_COPY.mute);
    expect(screen.getByTestId('call-camera').getAttribute('title')).toBeTruthy();
    expect(screen.getByTestId('call-cancel').getAttribute('title')).toBe(CALL_SCREEN_COPY.cancel);
    cleanup();
    render(<RoundButton testId="dotted" showLabel="sm" label="Chat" dot dotLabel="New message" icon={null} onClick={() => {}} />);
    expect(screen.getByTestId('dotted').getAttribute('title')).toBe('Chat (New message)');
    cleanup();
    render(<RoundButton testId="labelled" label="Accept" icon={null} onClick={() => {}} />);
    expect(screen.getByTestId('labelled').getAttribute('title'), 'a label that always shows needs no tooltip').toBeNull();
  });
  // The same through the call screen's own wiring: an unread message in the call's chat names itself in Chat's name
  // (P1857 D17: the word shows under the button, so the name is no longer a tooltip), and the wide screen's chat panel Close has a tooltip.
  it('an unread message names itself in the Chat name, and the chat panel Close has a tooltip', async () => {
    h.ctx.value = connected();
    render(tree([{ ...dm, unreadCount: 2 } as ChatSummary]));
    expect(screen.getByTestId('call-chat').getAttribute('aria-label')).toBe(`${CALL_SCREEN_COPY.chat} (${CALL_SCREEN_COPY.newMessages(2)})`);
    expect(screen.getByTestId('round-button-count').textContent).toBe('2');
    cleanup();
    h.desktop.value = true;
    show(connected());
    fireEvent.click(screen.getByTestId('call-chat'));
    const panel = await screen.findByTestId('call-chat-panel');
    const close = await within(panel).findByRole('button', { name: CALL_SCREEN_COPY.closeChat });
    expect(close.getAttribute('title')).toBe(CALL_SCREEN_COPY.closeChat);
  });
  // P1857 D12: the people chat and the Mirror are two tabs of one card, so they have one width by construction; the card is 380 px.
  it('the chat panel is one card of the Mirror\'s width on a wide window', async () => {
    h.desktop.value = true;
    show(connected());
    fireEvent.click(screen.getByTestId('call-chat'));
    const panel = await screen.findByTestId('call-chat-panel');
    expect(panel.className.split(/\s+/)).toContain('w-[380px]');
    expect(within(panel).getByTestId('conversation-stand-in')).toBeTruthy();
  });
  // New (review round 21, Codex 5): the panel's Close leaves with the panel, so focus goes back to Chat.
  it('closing the chat panel from its Close gives focus back to Chat', async () => {
    h.desktop.value = true;
    show(connected());
    fireEvent.click(screen.getByTestId('call-chat'));
    const panel = await screen.findByTestId('call-chat-panel');
    const close = await within(panel).findByRole('button', { name: CALL_SCREEN_COPY.closeChat });
    close.focus();
    fireEvent.click(close);
    expect(screen.queryByTestId('call-chat-panel')).toBeNull();
    // P1857 D69: focus moves after the panel is gone (focusSoon), to the way back to a hidden round if there is one, else to Chat.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('call-chat')));
  });
  // New (review round 21, Codex 3): the chat parts load on their own; one that fails leaves the call and End call on screen.
  it('a chat part that fails to load leaves the call on screen; the panel says so and can still close', async () => {
    h.fail.value = true;
    h.desktop.value = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    show(connected());
    fireEvent.click(screen.getByTestId('call-chat'));
    const panel = await screen.findByTestId('call-chat-panel');
    expect(await within(panel).findByText(CALL_SCREEN_COPY.chatNotLoaded)).toBeTruthy();
    expect(screen.getByTestId('chat-call-leave'), 'End call is still there').toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: CALL_SCREEN_COPY.closeChat }));
    expect(screen.queryByTestId('call-chat-panel')).toBeNull();
    // Changed (review round 22, Gemini 6): each failed part is reported, named.
    const parts = h.sentry.mock.calls.map((c) => (c[1] as { tags: { feature: string; part: string } }).tags);
    expect(parts).toContainEqual({ feature: 'p1711-call-screen', part: 'chat-panel' });
    expect(parts).toContainEqual({ feature: 'p1711-call-screen', part: 'chat-transcribe' });
    quiet.mockRestore();
  });
  // New (review round 33, Codex 5): the panel mounts again on each Chat press, so a part that keeps failing is reported
  // once per page load, not once per press; the Cost Budget counts at most two events per page load.
  it('a chat panel that keeps failing is reported to Sentry once, however often it is opened', async () => {
    h.fail.value = true;
    h.desktop.value = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    show(connected());
    for (let i = 0; i < 3; i += 1) {
      fireEvent.click(screen.getByTestId('call-chat'));
      const panel = await screen.findByTestId('call-chat-panel');
      expect(await within(panel).findByText(CALL_SCREEN_COPY.chatNotLoaded)).toBeTruthy();
      fireEvent.click(within(panel).getByRole('button', { name: CALL_SCREEN_COPY.closeChat }));
    }
    const panelReports = h.sentry.mock.calls.filter((c) => (c[1] as { tags: { part: string } }).tags.part === 'chat-panel');
    expect(panelReports).toHaveLength(1);
    quiet.mockRestore();
  });
  // New (review round 24, Codex 5): the failure line says to close and reopen first, since reopening remounts the panel
  // and recovers from an error that does not come back; a reload would end the call.
  // New (review round 25, Codex 2): a call in another chat, with the screen still open, starts the chat's Transcribe action
  // afresh, so an explanation opened for the first chat cannot start a recording in the second.
  it('a call in another chat starts the Transcribe action afresh', async () => {
    const other = { ...dm, conversationId: 'c2' } as ChatSummary;
    const view = show(connected());
    await act(async () => {});
    expect(h.mounts).toEqual(['c1']);
    h.ctx.value = connected({ conversationId: 'c2' });
    view.rerender(tree([dm, other]));
    await act(async () => {});
    expect(h.mounts, 'a new instance for the second chat').toEqual(['c1', 'c2']);
  });
  // New (review round 30, Codex 1): a call back in the same chat goes from leaving straight to joining, with no idle
  // between, so the chat key alone would keep the old call's explanation open into the new call.
  it('a call back in the same chat starts the Transcribe action afresh', async () => {
    const view = show(connected());
    await act(async () => {});
    expect(h.mounts).toEqual(['c1']);
    h.ctx.value = connected({ call: fakeCall({ status: 'leaving', tiles: [remote] as never }) });
    view.rerender(tree());
    h.ctx.value = connected({ call: fakeCall({ status: 'joining' }) });
    view.rerender(tree());
    await act(async () => {});
    expect(h.mounts, 'a new instance for the call back').toEqual(['c1', 'c1']);
  });
  // New (review round 31, Gemini 1): nor with no leaving render either, straight from in the call to joining the next.
  it('a call back in the same chat with no leaving render starts the Transcribe action afresh', async () => {
    const view = show(connected());
    await act(async () => {});
    expect(h.mounts).toEqual(['c1']);
    h.ctx.value = connected({ call: fakeCall({ status: 'joining' }) });
    view.rerender(tree());
    await act(async () => {});
    expect(h.mounts, 'a new instance for the call back').toEqual(['c1', 'c1']);
  });
  // New (review round 26, Gemini 3): the chat panel's boundary is keyed the same way, so a panel that failed in one chat
  // shows the next chat's messages when the call moves there with the screen still open.
  it('a chat panel that failed in one chat shows the next chat after a call there', async () => {
    h.fail.value = true;
    h.desktop.value = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const other = { ...dm, conversationId: 'c2' } as ChatSummary;
    const view = show(connected());
    fireEvent.click(screen.getByTestId('call-chat'));
    expect(await screen.findByText(CALL_SCREEN_COPY.chatNotLoaded)).toBeTruthy();
    h.fail.value = false;
    h.ctx.value = connected({ conversationId: 'c2' });
    view.rerender(tree([dm, other]));
    expect(await screen.findByTestId('conversation-stand-in')).toBeTruthy();
    quiet.mockRestore();
  });
  // New (review round 60, Codex 3): the chat panel is a narrow column, so a point card in it keeps its phone layout.
  it('the wide screen chat panel is a narrow column', async () => {
    h.desktop.value = true;
    show(connected());
    fireEvent.click(screen.getByTestId('call-chat'));
    expect((await screen.findByTestId('conversation-stand-in')).getAttribute('data-narrow')).toBe('true');
  });
  // New (review round 32, Gemini 3): and in a call back in the same chat, the screen left open between the calls.
  it('a chat panel that failed shows the chat in a call back in the same chat', async () => {
    h.fail.value = true;
    h.desktop.value = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = show(connected());
    fireEvent.click(screen.getByTestId('call-chat'));
    expect(await screen.findByText(CALL_SCREEN_COPY.chatNotLoaded)).toBeTruthy();
    h.fail.value = false;
    h.ctx.value = connected({ call: fakeCall({ status: 'joining' }) });
    view.rerender(tree());
    expect(await screen.findByTestId('conversation-stand-in')).toBeTruthy();
    quiet.mockRestore();
  });
  it('a chat panel that failed shows the chat once it is closed and opened again', async () => {
    h.fail.value = true;
    h.desktop.value = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    show(connected());
    fireEvent.click(screen.getByTestId('call-chat'));
    const panel = await screen.findByTestId('call-chat-panel');
    expect(await within(panel).findByText(CALL_SCREEN_COPY.chatNotLoaded)).toBeTruthy();
    h.fail.value = false;
    fireEvent.click(within(panel).getByRole('button', { name: CALL_SCREEN_COPY.closeChat }));
    fireEvent.click(screen.getByTestId('call-chat'));
    expect(await screen.findByTestId('conversation-stand-in')).toBeTruthy();
    quiet.mockRestore();
  });
  // New (review round 27, Codex 5): the failure line is announced, since focus stays on the Chat control.
  it('a chat panel that failed announces it', async () => {
    h.fail.value = true;
    h.desktop.value = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    show(connected());
    fireEvent.click(screen.getByTestId('call-chat'));
    const panel = await screen.findByTestId('call-chat-panel');
    // Changed (review round 28, Gemini 3): the line arrives just after the alert mounts, so the wait is for its text.
    const alert = await within(panel).findByRole('alert');
    await waitFor(() => expect(alert.textContent).toBe(CALL_SCREEN_COPY.chatNotLoaded));
    quiet.mockRestore();
  });
  // New (review round 28, Gemini 3): the alert is mounted empty and filled after, so the line is a change to it.
  it('the failure line is not in the alert as first mounted', () => {
    const first = renderToStaticMarkup(<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />);
    expect(first).toContain('role="alert"');
    expect(first).not.toContain(CALL_SCREEN_COPY.chatNotLoaded);
  });
  // New (review round 24): a part that could not be downloaded after a new deploy is the expected stale-tab case, which
  // the app does not report as an application error (src/lib/chunk-error.ts); the panel still says so.
  it('a stale-deploy download failure shows the line but is not reported to Sentry', async () => {
    h.fail.value = true;
    h.failMessage.value = 'Failed to fetch dynamically imported module: /assets/ConversationPane-abc123.js';
    h.desktop.value = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    show(connected());
    fireEvent.click(screen.getByTestId('call-chat'));
    const panel = await screen.findByTestId('call-chat-panel');
    expect(await within(panel).findByText(CALL_SCREEN_COPY.chatNotLoaded)).toBeTruthy();
    expect(h.sentry).not.toHaveBeenCalled();
    quiet.mockRestore();
  });
  // New (review round 50, Codex 4): a network failure is not reported and does not use up the part's one report.
  it('a network failure is not reported, and a later real failure of the same part still is', async () => {
    const { reportCallPartFailure } = await import('@/app/components/calls/call-part-reports');
    reportCallPartFailure(new TypeError('Failed to fetch'), 'chat');
    expect(h.sentry).not.toHaveBeenCalled();
    reportCallPartFailure(new Error('render defect'), 'chat');
    expect(h.sentry).toHaveBeenCalledTimes(1);
  });
  // New (review round 51, Codex 3): an Error with no message is a defect, not a network failure, and is reported.
  it('a render error with no message is reported', async () => {
    const { reportCallPartFailure } = await import('@/app/components/calls/call-part-reports');
    reportCallPartFailure(new Error(), 'chat');
    expect(h.sentry).toHaveBeenCalledTimes(1);
  });
  // New (review round 22, Codex 4 and Gemini 5): while the chat's code downloads the panel shows placeholders, and after
  // 10 s a line, never a blank column (P1586).
  it('a chat that is slow to load shows placeholders, then after 10 s says so', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      h.hang.value = true;
      h.desktop.value = true;
      show(connected());
      fireEvent.click(screen.getByTestId('call-chat'));
      const panel = await screen.findByTestId('call-chat-panel');
      const wait = await within(panel).findByRole('status', { name: CALL_SCREEN_COPY.chatLoading });
      expect(wait.getAttribute('aria-busy')).toBe('true');
      // New (review round 24, Codex 4 and Gemini 5): the wait draws the chat list's four message rows.
      expect(wait.children, 'four placeholder rows').toHaveLength(4);
      // Each row on its own, so a broken row cannot hide behind the total (review round 25, Codex 6).
      [...wait.children].forEach((row, i) => expect(row.querySelectorAll('[aria-hidden="true"]').length, `row ${i + 1}: three skeleton blocks`).toBe(3));
      expect(within(panel).queryByText(CALL_SCREEN_COPY.chatSlow)).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(10_100); });
      // Changed (review round 23, Gemini 4): the slow line appears in the SAME status region, no longer busy, so a screen
      // reader announces it (a region mounted with its text can go unannounced, and a busy one holds it back).
      expect(within(panel).getByRole('status', { name: CALL_SCREEN_COPY.chatLoading })).toBe(wait);
      expect(wait.getAttribute('aria-busy')).toBe('false');
      expect(within(wait).getByText(CALL_SCREEN_COPY.chatSlow)).toBeTruthy();
      expect(within(panel).getByRole('button', { name: CALL_SCREEN_COPY.closeChat }), 'Close is still there').toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
  it('Mute and Camera act on the engine call', () => {
    const ctx = connected();
    show(ctx);
    fireEvent.click(screen.getByTestId('chat-call-mute'));
    fireEvent.click(screen.getByTestId('chat-call-camera'));
    expect(ctx.call.toggleMute).toHaveBeenCalled();
    expect(ctx.call.toggleCamera).toHaveBeenCalled();
  });
  // Review round 4 (Gemini 7): a busy control ignores the press itself; control: once not busy, the press acts.
  it('Camera while the camera is starting does nothing on a press; control: when not starting, it acts', () => {
    const busy = connected({ call: fakeCall({ status: 'in-call', tiles: [remote] as never, cameraPending: true }) });
    const view = show(busy);
    fireEvent.click(screen.getByTestId('chat-call-camera'));
    expect(busy.call.toggleCamera).not.toHaveBeenCalled();
    view.unmount();
    const idle = connected();
    show(idle);
    fireEvent.click(screen.getByTestId('chat-call-camera'));
    expect(idle.call.toggleCamera).toHaveBeenCalledTimes(1);
  });
  // New (review round 5, Codex 8): End call is the other busy control on this screen; the connected test above is its control.
  it('End call while the call is already leaving does nothing on a press', () => {
    const ctx = connected({ call: fakeCall({ status: 'leaving', tiles: [remote] as never }) });
    show(ctx);
    fireEvent.click(screen.getByTestId('chat-call-leave'));
    expect(ctx.leave).not.toHaveBeenCalled();
  });
  // New (review round 6, Codex 5): a busy control takes no pointer (no hover change) and still takes keyboard focus.
  // jsdom applies no Tailwind, so the class is what is checked; the hover itself is seen in the browser.
  // Changed (review round 20, Codex 4): "takes no pointer" also hid a busy control's tooltip under 640 px, where its label
  // is hidden. It now shows no hover change and keeps the pointer; a press still does nothing (the test above).
  // Changed (P1918 D2): run at a desktop, where Leave shows its word; a phone's dock has no words.
  it('a busy control shows no hover change, keeps its word and keyboard focus; control: a control that is not busy changes on hover', () => {
    h.desktop.value = true;
    show(connected({ call: fakeCall({ status: 'leaving', tiles: [remote] as never }) }));
    const end = screen.getByTestId('chat-call-leave');
    expect(end.className).not.toContain('hover:');
    expect(end.className).not.toContain('pointer-events-none');
    // P1857 D17: Leave shows its word, so its name needs no tooltip; the word and the name are both there.
    // P1920 D1: End call in a one-on-one
    expect(end.getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.endCall);
    expect(end.parentElement!.textContent).toBe(CALL_SCREEN_COPY.endCall);
    end.focus();
    expect(document.activeElement).toBe(end);
    expect(screen.getByTestId('chat-call-mute').className).toContain('hover:');
  });
  // New (review round 7, Codex 7): Safari does not focus a tapped button, so a control focuses itself on a press, and the
  // first-time box can return focus to it. The test moves focus away first, since a jsdom click focuses nothing either.
  it('a pressed control takes focus, so the box it opens can give focus back to it', () => {
    show(connected());
    const mute = screen.getByTestId('chat-call-mute');
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.click(mute);
    expect(document.activeElement).toBe(mute);
  });
  // Review round 4 (visual check): the page behind does not scroll while the screen is up, and scrolls again after.
  // Changed (review round 5, Gemini 6, Codex 6): the lock is now a class on the page root (its rule, in index.css, also
  // releases the scrollbar gutter), so the test reads the class. A body style set by a dialog is left alone.
  it('while the screen is up the page does not scroll; closing gives the page its scrolling back', () => {
    document.body.style.overflow = 'hidden'; // a dialog's own lock, already on
    const view = show(connected());
    expect(document.documentElement.classList.contains('call-screen-open')).toBe(true);
    document.body.style.overflow = ''; // the dialog closes while the call screen is up
    view.unmount();
    expect(document.documentElement.classList.contains('call-screen-open')).toBe(false);
    expect(document.body.style.overflow).toBe('');
  });
  // P1711 D24: Mute and Camera labels name what pressing does (this replaces the old panel's per-state camera test).
  it('the labels follow the state: muted, camera off, starting, on', () => {
    const states: [Partial<ReturnType<typeof fakeCall>>, string, string][] = [
      [{}, ROOM_CALL_COPY.mute, ROOM_CALL_COPY.turnCameraOn],
      [{ muted: true }, ROOM_CALL_COPY.unmute, ROOM_CALL_COPY.turnCameraOn],
      [{ cameraPending: true }, ROOM_CALL_COPY.mute, ROOM_CALL_COPY.cameraStarting],
      [{ cameraOn: true }, ROOM_CALL_COPY.mute, ROOM_CALL_COPY.turnCameraOff],
    ];
    for (const [over, mute, camera] of states) {
      const view = show(connected({ call: fakeCall({ status: 'in-call', tiles: [remote] as never, ...over }) }));
      expect(screen.getByTestId('chat-call-mute').getAttribute('aria-label')).toBe(mute);
      expect(screen.getByTestId('chat-call-camera').getAttribute('aria-label')).toBe(camera);
      view.unmount();
    }
  });
  it('a lost microphone hides Mute and shows the ask-again notice; a blocked sound shows its line', () => {
    const ctx = connected({ call: fakeCall({ status: 'in-call', tiles: [remote] as never, micLost: true, audioBlocked: true }) });
    show(ctx);
    expect(screen.queryByTestId('chat-call-mute')).toBeNull();
    expect(screen.getByTestId('chat-call-mic-again').textContent).toBe(ROOM_CALL_COPY.micAskAgain);
    expect(screen.getByTestId('chat-call-sound').textContent).toBe(ROOM_CALL_COPY.soundBlocked);
  });
  it('a refused camera shows the note', () => {
    show(connected({ direct: fakeDirect({ cameraRefused: true }) }));
    expect(screen.getByText(CALL_SCREEN_COPY.cameraRefused)).toBeTruthy();
  });
  // P1857 D12: opening the chat never leaves the call; on a phone it is a sheet over the call.
  it('Chat on a phone opens the call chat over the call and leaves the call up', async () => {
    const ctx = connected();
    show(ctx);
    fireEvent.click(screen.getByTestId('call-chat'));
    const sheet = await screen.findByTestId('call-mobile-drawer');
    expect(within(sheet).getByTestId('conversation-stand-in')).toBeTruthy();
    expect(ctx.setScreenOpen).not.toHaveBeenCalled();
    expect(goToChat).not.toHaveBeenCalled();
    expect(screen.getByTestId('call-screen')).toBeTruthy();
  });
  it('ringing: Mute, Camera and Cancel, and Cancel closes the outgoing call', () => {
    const direct = fakeDirect({ outgoing: { conversationId: 'c1', video: false, callId: 'call1', phase: 'ringing', refusal: null } });
    show(fakeCtx({ screenOpen: true, direct }));
    expect(screen.getByTestId('call-screen').getAttribute('data-mode')).toBe('ringing');
    // P1857 D14: the top bar's one status line names the chat, then the state.
    expect(screen.getByTestId('call-screen-status').textContent).toBe(`Alex · ${CALL_SCREEN_COPY.ringing}`);
    expect(screen.queryByTestId('chat-call-leave')).toBeNull();
    fireEvent.click(screen.getByTestId('call-cancel'));
    expect(direct.closeOutgoing).toHaveBeenCalled();
  });
  it('an outcome offers Call again (same audio or video) and Close', () => {
    const direct = fakeDirect({ outgoing: { conversationId: 'c1', video: true, callId: 'call1', phase: 'declined', refusal: null } });
    const ctx = fakeCtx({ screenOpen: true, direct });
    show(ctx);
    expect(screen.getByTestId('call-screen-status').textContent).toBe(`Alex · ${CALL_SCREEN_COPY.declined}`);
    fireEvent.click(screen.getByTestId('call-again'));
    expect(ctx.ring).toHaveBeenCalledWith('c1', true);
    fireEvent.click(screen.getByTestId('call-close'));
    expect(direct.closeOutgoing).toHaveBeenCalled();
    // Review round 2 (Codex 14): Close backs out, so it is a ghost button with no box (design-system button rule 3).
    expect(screen.getByTestId('call-close').className.split(/\s+/).filter((c) => /^border(-|$)/.test(c))).toEqual([]);
  });
  it('an abnormal end shows its message with OK, which dismisses', () => {
    const ctx = fakeCtx({ screenOpen: true, lastConversationId: 'c1', call: fakeCall({ status: 'failed', failure: 'removed' as never }) });
    show(ctx);
    expect(screen.getByTestId('call-screen').getAttribute('data-mode')).toBe('ended');
    fireEvent.click(screen.getByTestId('call-screen-ok'));
    expect(ctx.dismiss).toHaveBeenCalled();
  });
});

// Review round 5f (Opus F1): under StrictMode (dev, and the e2e server) the screen's remount read the screen itself as where
// focus had been, so closing it left focus on the page body. The real screen, not the focus-trap stand-in, is rendered here.
describe('P1711 CallScreen closing gives focus back to the page control (review round 5f, Opus F1)', () => {
  function openThenClose(wrap: (el: React.ReactElement) => React.ReactElement) {
    h.ctx.value = connected({ screenOpen: false });
    const view = render(wrap(tree()));
    screen.getByTestId('nav').focus();
    h.ctx.value = connected();
    view.rerender(wrap(tree()));
    expect(screen.getByTestId('call-screen').contains(document.activeElement)).toBe(true);
    h.ctx.value = connected({ screenOpen: false });
    view.rerender(wrap(tree()));
  }
  it('under StrictMode', () => {
    openThenClose((el) => <StrictMode>{el}</StrictMode>);
    expect(document.activeElement).toBe(screen.getByTestId('nav'));
  });
  it('control: without StrictMode', () => {
    openThenClose((el) => el);
    expect(document.activeElement).toBe(screen.getByTestId('nav'));
  });
});
