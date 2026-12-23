/**
 * @file p1520-mirror-ui.test.tsx
 * @description P1520 Mirror v2 in the chat UI, with the services mocked:
 *  - a mirror reply renders as the mirror (its face and name, "reading" caption) and offers only Reply;
 *  - a private @mirror row shown in a channel is marked private and takes no actions;
 *  - thinking / failed (Try again) / capped states under the owner's message;
 *  - the portrait under the navy agent tint, falling back to the glyph;
 *  - the @ picker lists the mirror as private, and picking it switches the composer into private mode;
 *  - MirrorProvider asks for a reply exactly once per own mirror message, never for anyone else's or a channel's,
 *    and asks nothing when the server says the mirror is off.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState, type ReactNode } from 'react';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-mappers';

const mirrorSvc = vi.hoisted(() => ({
  askMirror: vi.fn(),
  getMirrorAvailability: vi.fn(),
  getMirrorProfile: vi.fn(),
  listMirrorAsks: vi.fn(),
  listMirrorJobs: vi.fn(),
  newMirrorFace: vi.fn(),
  requestMirrorReply: vi.fn(),
  setMirrorGender: vi.fn(),
}));
const checkPlanUsage = vi.hoisted(() => vi.fn());
vi.mock('@/app/components/plans/plan-usage-warning', () => ({ checkPlanUsage, withdrawUsageWarning: vi.fn() }));
vi.mock('@/app/data/mirror-service', () => mirrorSvc);
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'user-id-me' } }) }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

import { ChatContext, type ChatContextValue, type ChatEvent } from '@/app/pages/chat/chat-state';
import { MirrorContext, type MirrorContextValue } from '@/app/pages/chat/mirror-state';
import { MirrorProvider } from '@/app/pages/chat/mirror-provider';
import { registerCanvasThread, resetCanvasThreads } from '@/app/pages/chat/canvas-thread-registry';
import { MessageRow, type MessageActions } from '@/app/pages/chat/MessageRow';
import { MirrorMark } from '@/app/pages/chat/chat-kit';
import { Composer } from '@/app/pages/chat/Composer';
import { matchMentions, mentionQuery, type MentionEntry } from '@/app/pages/chat/mention-picker';
import { MirrorInfoDialog } from '@/app/pages/chat/MirrorInfoDialog';
import { ConversationHeader, type HeaderActions } from '@/app/pages/chat/ConversationHeader';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ME = 'user-id-me';
const MIRROR_ID = 'conv-mirror-1';
const CHANNEL_ID = 'conv-group-1';

const mirrorChat: ChatSummary = {
  conversationId: MIRROR_ID, kind: 'mirror', title: 'Mira', other: null, org: null, event: null, ownerFirstName: 'Test',
  lastMessage: null, unreadCount: 0, manualUnread: false, archived: false, lastReadAt: null, isPartner: false,
  membersSince: null, canSend: true, blockedByMe: false,
};
const channelChat: ChatSummary = {
  ...mirrorChat, conversationId: CHANNEL_ID, kind: 'group', title: null, org: { id: 'org-1', slug: 'test-org', name: 'Test Org' },
};

function msg(over: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'msg-1', conversationId: MIRROR_ID, authorId: ME, body: 'hello', createdAt: new Date().toISOString(), editedAt: null,
    deletedAt: null, isDeleted: false, replyToId: null, threadRootId: null, forwardedFromMessageId: null, forwardAuthorId: null,
    forwardSnapshot: null, kind: 'message', attachmentKind: null, attachmentId: null, clientId: null, contextConversationId: null, ...over,
  };
}

function chatValue(over: Partial<ChatContextValue> = {}): ChatContextValue {
  return {
    userId: ME, status: 'ready', error: null, chats: [mirrorChat, channelChat], unreadCount: 0,
    refresh: vi.fn(), setArchived: vi.fn(), setManualUnread: vi.fn(), markRead: vi.fn(), subscribe: () => () => undefined,
    setViewing: vi.fn(), revision: 0, authors: {}, missingAuthors: new Set(), ensureAuthors: vi.fn(), outbox: [],
    sendMessage: vi.fn(), retrySend: vi.fn(), discardSend: vi.fn(), block: vi.fn(), unblock: vi.fn(), goToChat: vi.fn(),
    resync: vi.fn(), ...over,
  } as ChatContextValue;
}

function mirrorValue(over: Partial<MirrorContextValue> = {}): MirrorContextValue {
  return {
    enabled: true, profile: { conversationId: MIRROR_ID, portraitUrl: null, credit: null, gender: null }, portraitStatus: 'idle',
    statusFor: () => undefined, requestReply: vi.fn(), loadStatuses: vi.fn(), ask: vi.fn(), newFace: vi.fn(),
    ensurePortrait: vi.fn(), setGender: vi.fn(), ...over,
  };
}

const actions: MessageActions = {
  onReply: vi.fn(), onForward: vi.fn(), onClarify: vi.fn(), onMarkUnread: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn(),
  onRetry: vi.fn(), onDiscard: vi.fn(), onJumpTo: vi.fn(), lookup: vi.fn(async () => null), getLoaded: () => undefined, version: 0,
};

function wrap(ui: ReactNode, chat = chatValue(), mirror: MirrorContextValue | null = mirrorValue()) {
  return render(
    <MemoryRouter>
      <ChatContext.Provider value={chat}>
        <MirrorContext.Provider value={mirror}>{ui}</MirrorContext.Provider>
      </ChatContext.Provider>
    </MemoryRouter>,
  );
}

function row(m: ChatMessage, extra: { privateHere?: boolean; mine?: boolean } = {}) {
  return (
    <ul>
      <MessageRow msg={m} mine={extra.mine ?? m.authorId === ME} viewerId={ME} author={undefined} authors={{}} compact={false} highlight={false} actions={actions} privateHere={extra.privateHere} />
    </ul>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('P1520 mirror reply rows', () => {
  it('a reply renders as the mirror, with no reading footer, and its menu offers only Reply and Copy text', () => {
    wrap(row(msg({ id: 'agent-1', kind: 'agent', authorId: null, body: 'She may be tired.', replyToId: 'msg-1' })));
    const author = screen.getByTestId('mirror-author');
    expect(author).toHaveTextContent('Mira');
    expect(author).toHaveTextContent('Your mirror');
    expect(screen.queryByText('Deleted user')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mirror-reading')).not.toBeInTheDocument(); // P1554: the footer is gone
    const bar = screen.getByRole('toolbar', { name: 'Message actions' });
    // The hover bar carries only Clarify (never on the mirror's own reply) and the three dots; Reply and Copy text are in the one menu.
    for (const name of ['Reply', 'Forward', 'Thread', /Clarify/]) {
      expect(within(bar).queryByRole('button', { name })).not.toBeInTheDocument();
    }
    fireEvent.click(within(bar).getByRole('button', { name: 'More actions' }));
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Reply', 'Copy text']);
  });

  it('CONTROL: an ordinary own message still offers Clarify and More actions on the bar, and Forward in the menu', () => {
    wrap(row(msg({ id: 'own-1' })));
    const bar = screen.getByRole('toolbar', { name: 'Message actions' });
    expect(within(bar).getByRole('button', { name: /Clarify/ })).toBeInTheDocument();
    expect(within(bar).queryByRole('button', { name: 'Forward' })).not.toBeInTheDocument();
    fireEvent.click(within(bar).getByRole('button', { name: 'More actions' }));
    expect(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Forward' })).toBeInTheDocument();
  });

  it('a private row shown in a channel is marked private and takes no actions', () => {
    wrap(row(msg({ id: 'ask-1', body: 'what does B mean?', contextConversationId: CHANNEL_ID }), { privateHere: true }));
    expect(screen.getByTestId('mirror-private')).toHaveTextContent('Private: only you see this');
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
  });

  it('in the mirror itself, an ask says which channel it was asked in, and offers no Forward or Clarify', () => {
    wrap(row(msg({ id: 'ask-2', contextConversationId: CHANNEL_ID })));
    expect(screen.getByTestId('mirror-private')).toHaveTextContent('Asked privately in Test Org · General');
    const bar = screen.getByRole('toolbar', { name: 'Message actions' });
    expect(within(bar).queryByRole('button', { name: 'Forward' })).not.toBeInTheDocument();
    expect(within(bar).queryByRole('button', { name: /Clarify/ })).not.toBeInTheDocument();
  });

  it('shows thinking, capped, and failed with a Try again that asks again', () => {
    const requestReply = vi.fn();
    const { unmount } = wrap(row(msg({ id: 't1' })), chatValue(), mirrorValue({ statusFor: () => 'thinking' }));
    expect(screen.getByTestId('mirror-thinking')).toHaveTextContent('Mira is thinking');
    unmount();
    const r2 = wrap(row(msg({ id: 't2' })), chatValue(), mirrorValue({ statusFor: () => 'capped' }));
    expect(screen.getByTestId('mirror-capped')).toHaveTextContent('Try again tomorrow');
    r2.unmount();
    wrap(row(msg({ id: 't3' })), chatValue(), mirrorValue({ statusFor: () => 'failed', requestReply }));
    fireEvent.click(within(screen.getByTestId('mirror-failed')).getByRole('button', { name: 'Try again' }));
    expect(requestReply).toHaveBeenCalledWith('t3');
  });

  it('shows no mirror state under someone else\'s message, or without the provider', () => {
    wrap(row(msg({ id: 'o1', authorId: 'user-id-other' }), { mine: false }), chatValue(), mirrorValue({ statusFor: () => 'thinking' }));
    expect(screen.queryByTestId('mirror-thinking')).not.toBeInTheDocument();
  });
});

describe('P1520 portrait', () => {
  it('shows the owner\'s portrait under the navy agent tint', () => {
    wrap(<MirrorMark size="md" />, chatValue(), mirrorValue({ profile: { conversationId: MIRROR_ID, portraitUrl: 'https://example.com/p.png', credit: null, gender: null } }));
    expect(screen.getByTestId('mirror-portrait')).toHaveAttribute('src', 'https://example.com/p.png');
    const tint = screen.getByTestId('agent-tint');
    expect(tint.style.backgroundColor).toBe('rgb(30, 58, 138)');
    expect(tint.style.mixBlendMode).toBe('color');
    expect(tint.style.opacity).toBe('0.75');
  });

  it('falls back to the glyph without a portrait, when the image fails, and outside the provider', () => {
    const { unmount } = wrap(<MirrorMark />);
    expect(screen.getByTestId('mirror-glyph')).toBeInTheDocument();
    unmount();
    const r = wrap(<MirrorMark />, chatValue(), mirrorValue({ profile: { conversationId: MIRROR_ID, portraitUrl: 'https://example.com/broken.png', credit: null, gender: null } }));
    fireEvent.error(screen.getByTestId('mirror-portrait'));
    expect(screen.getByTestId('mirror-glyph')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-tint')).not.toBeInTheDocument();
    r.unmount();
    render(<MirrorMark />);
    expect(screen.getByTestId('mirror-glyph')).toBeInTheDocument();
  });
});

describe('P1520 @ picker and private mode', () => {
  const entry: MentionEntry = { id: 'mirror', label: 'Mira', detail: 'Your mirror (private)', mark: <span />, keywords: ['mirror'] };

  it('finds the @query before the caret only at a word start', () => {
    expect(mentionQuery('hi @mi', 6)).toBe('mi');
    expect(mentionQuery('@', 1)).toBe('');
    expect(mentionQuery('mail@x', 6)).toBeNull();
    // P1521: a query may hold spaces ("@john s"), so typing on after a name closes the picker because nothing matches.
    expect(mentionQuery('hi @mi ', 7)).toBeNull();
    expect(matchMentions([entry], mentionQuery('hi @mi there', 12) ?? 'mi')).toEqual([]);
    expect(matchMentions([entry], 'mir')).toEqual([entry]);
    expect(matchMentions([entry], 'MI')).toEqual([entry]);
    expect(matchMentions([entry], 'bob')).toEqual([]);
  });

  it('typing @ lists the mirror as private; picking it switches to private mode without inserting text', () => {
    const onPrivateChange = vi.fn();
    wrap(<Composer draftKey="t:1" placeholder="Message Test Org" onSend={vi.fn()} mentions={[entry]} onPrivateChange={onPrivateChange} />);
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'hey @', selectionStart: 5 } });
    const picker = screen.getByTestId('mention-picker');
    expect(picker).toHaveTextContent('Mira');
    expect(picker).toHaveTextContent('Your mirror (private)');
    fireEvent.click(within(picker).getByRole('option'));
    expect(onPrivateChange).toHaveBeenCalledWith(entry);
    expect((field as HTMLTextAreaElement).value).toBe('hey ');
  });

  it('private mode is visible, says only you see it, hides attachments and can be left', () => {
    const onPrivateChange = vi.fn();
    wrap(<Composer draftKey="t:2" placeholder="Message Test Org" onSend={vi.fn()} onAttach={vi.fn()} mentions={[entry]} privateTo={entry} onPrivateChange={onPrivateChange} />);
    expect(screen.getByTestId('private-mode')).toHaveTextContent('Private: only you see this');
    expect(screen.getByTestId('composer').querySelector('form')).toHaveAttribute('data-private', 'true');
    expect(screen.getByRole('textbox', { name: 'Ask Mira privately' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Attach' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop asking privately' }));
    expect(onPrivateChange).toHaveBeenCalledWith(null);
  });

  it('Backspace on an empty field does not leave private mode; Escape does (review fix)', () => {
    const onPrivateChange = vi.fn();
    wrap(<Composer draftKey="t:4" placeholder="Message Test Org" onSend={vi.fn()} mentions={[entry]} privateTo={entry} onPrivateChange={onPrivateChange} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Backspace' });
    expect(onPrivateChange).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(onPrivateChange).toHaveBeenCalledWith(null);
  });

  it('a private send that fails after leaving private mode never shows its text in the public composer (review round 2)', async () => {
    let reject: () => void = () => undefined;
    const onSend = vi.fn(() => new Promise<boolean>((_, r) => { reject = () => r(new Error('down')); }));
    function Harness() {
      const [p, setP] = useState<MentionEntry | null>(entry);
      return <Composer draftKey={`t:5${p ? ':private' : ''}`} placeholder="Message Test Org" onSend={onSend} mentions={[entry]} privateTo={p} onPrivateChange={setP} />;
    }
    wrap(<Harness />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'is B passive-aggressive?' } });
    fireEvent.submit(screen.getByTestId('composer').querySelector('form') as HTMLFormElement);
    fireEvent.click(screen.getByRole('button', { name: 'Stop asking privately' }));
    await act(async () => reject());
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value, 'nothing private in the public field').toBe('');
  });

  it('CONTROL: without mentions, typing @ opens nothing', () => {
    wrap(<Composer draftKey="t:3" placeholder="Message Test Org" onSend={vi.fn()} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '@', selectionStart: 1 } });
    expect(screen.queryByTestId('mention-picker')).not.toBeInTheDocument();
  });
});

describe('P1520 mirror info panel', () => {
  it('shows the face, the name and role, Rename and New portrait, and no face (gender) choice (P1537)', () => {
    const newFace = vi.fn();
    const onRename = vi.fn();
    wrap(<MirrorInfoDialog chat={mirrorChat} onRename={onRename} onClose={vi.fn()} />, chatValue(),
      mirrorValue({ newFace, profile: { conversationId: MIRROR_ID, portraitUrl: null, credit: { artist: 'Test Artist', movement: null }, gender: 'male' } }));
    const panel = screen.getByTestId('mirror-info');
    expect(within(panel).getByRole('heading', { name: 'Mira' })).toBeInTheDocument();
    expect(panel).toHaveTextContent('Your mirror');
    expect(screen.getByTestId('mirror-credit')).toHaveTextContent('Test Artist');
    expect(within(panel).queryByRole('radiogroup')).not.toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'New portrait' }));
    expect(newFace).toHaveBeenCalled();
    fireEvent.click(within(panel).getByRole('button', { name: 'Rename' }));
    expect(onRename).toHaveBeenCalled();
  });

  it('where the mirror cannot paint (prod), shows no New portrait and no face choice', () => {
    wrap(<MirrorInfoDialog chat={mirrorChat} onRename={vi.fn()} onClose={vi.fn()} />, chatValue(), mirrorValue({ enabled: false }));
    expect(screen.queryByRole('button', { name: 'New portrait' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rename' })).toBeInTheDocument();
  });
});

describe('P1520 MirrorProvider', () => {
  function setup(enabled: boolean) {
    const listeners = new Set<(e: ChatEvent) => void>();
    const resync = vi.fn();
    mirrorSvc.getMirrorAvailability.mockResolvedValue(enabled);
    mirrorSvc.getMirrorProfile.mockResolvedValue({ conversationId: MIRROR_ID, portraitUrl: null, credit: null, gender: null });
    mirrorSvc.requestMirrorReply.mockResolvedValue('done');
    const chat = chatValue({ subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); }, resync });
    let seen: MirrorContextValue | null = null;
    function Probe() {
      seen = (globalThis as unknown as { __ctx?: MirrorContextValue }).__ctx ?? null;
      return null;
    }
    render(
      <ChatContext.Provider value={chat}>
        <MirrorProvider enabled>
          <MirrorContext.Consumer>{(v) => { (globalThis as unknown as { __ctx?: MirrorContextValue | null }).__ctx = v; return <Probe />; }}</MirrorContext.Consumer>
        </MirrorProvider>
      </ChatContext.Provider>,
    );
    const fire = (e: ChatEvent) => act(() => listeners.forEach((l) => l(e)));
    return { fire, resync, ctx: () => seen ?? (globalThis as unknown as { __ctx: MirrorContextValue }).__ctx };
  }

  it('asks once for an own message in the mirror, from either the send or its Realtime copy', async () => {
    const { fire, resync } = setup(true);
    await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
    await act(async () => undefined);
    const m = msg({ id: 'own-mirror-1' });
    fire({ type: 'sent', message: m });
    fire({ type: 'message', event: { type: 'INSERT', message: m } });
    await waitFor(() => expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledTimes(1));
    expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledWith('own-mirror-1');
    await waitFor(() => expect(resync).toHaveBeenCalled());
  });

  it('P1845: checks the plan use after an answer, whether its live copy or the request says so first', async () => {
    checkPlanUsage.mockClear();
    const { fire } = setup(true);
    await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
    await act(async () => undefined);
    fire({ type: 'sent', message: msg({ id: 'use-1' }) });
    await waitFor(() => expect(checkPlanUsage).toHaveBeenCalledTimes(1));
    mirrorSvc.requestMirrorReply.mockReturnValue(new Promise(() => undefined));
    fire({ type: 'sent', message: msg({ id: 'use-2' }) });
    await act(async () => undefined);
    expect(checkPlanUsage).toHaveBeenCalledTimes(1);
    fire({ type: 'message', event: { type: 'INSERT', message: msg({ id: 'answer-2', kind: 'agent', authorId: null, replyToId: 'use-2' }) } });
    expect(checkPlanUsage).toHaveBeenCalledTimes(2);
    // P1892: only the Mirror has an early warning, so the check takes the person alone.
    expect(checkPlanUsage.mock.calls).toEqual([['user-id-me'], ['user-id-me']]);
  });

  it('never asks for someone else\'s message, a channel message, its own reply, or an edit', async () => {
    const { fire } = setup(true);
    await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
    await act(async () => undefined);
    fire({ type: 'message', event: { type: 'INSERT', message: msg({ id: 'x1', authorId: 'user-id-other' }) } });
    fire({ type: 'message', event: { type: 'INSERT', message: msg({ id: 'x2', conversationId: CHANNEL_ID }) } });
    fire({ type: 'message', event: { type: 'INSERT', message: msg({ id: 'x3', kind: 'agent', authorId: null, replyToId: 'y' }) } });
    fire({ type: 'message', event: { type: 'UPDATE', message: msg({ id: 'x4' }) } });
    fire({ type: 'message', event: { type: 'INSERT', message: msg({ id: 'x5', kind: 'forward' }) } });
    await act(async () => undefined);
    expect(mirrorSvc.requestMirrorReply).not.toHaveBeenCalled();
    // CONTROL: the same harness does ask for an own mirror message
    fire({ type: 'message', event: { type: 'INSERT', message: msg({ id: 'x6', kind: 'clarify' }) } });
    await waitFor(() => expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledWith('x6'));
  });

  it('P1536: sends no reply request for a message in a canvas draft thread, and still asks in an ordinary mirror thread', async () => {
    resetCanvasThreads();
    registerCanvasThread('canvas-root-1');
    const { fire } = setup(true);
    await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
    await act(async () => undefined);
    fire({ type: 'sent', message: msg({ id: 'in-canvas', threadRootId: 'canvas-root-1' }) });
    fire({ type: 'message', event: { type: 'INSERT', message: msg({ id: 'in-canvas-2', threadRootId: 'canvas-root-1' }) } });
    await act(async () => undefined);
    expect(mirrorSvc.requestMirrorReply).not.toHaveBeenCalled();
    // CONTROL: an ordinary thread of the same mirror, and a message outside any thread, are still asked
    fire({ type: 'sent', message: msg({ id: 'in-plain', threadRootId: 'plain-root-1' }) });
    fire({ type: 'sent', message: msg({ id: 'no-thread' }) });
    await waitFor(() => expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledTimes(2));
    expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledWith('in-plain');
    expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledWith('no-thread');
    resetCanvasThreads();
  });

  it('P1536: a message the server made no job for ("no job" answer) ends quietly: no failed or capped state, no status polling, no retry', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      resetCanvasThreads(); // the thread is not known to this tab yet (the answer is what is under test)
      const { fire, ctx } = setup(true);
      await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
      await act(async () => undefined);
      mirrorSvc.requestMirrorReply.mockResolvedValueOnce('cancelled');
      fire({ type: 'sent', message: msg({ id: 'no-job-1', threadRootId: 'canvas-root-late' }) });
      await act(async () => undefined);
      expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledTimes(1);
      expect(ctx().statusFor('no-job-1')).toBeUndefined();
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(ctx().statusFor('no-job-1')).toBeUndefined();
      expect(mirrorSvc.listMirrorJobs).not.toHaveBeenCalled();
      expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a message that arrives before availability is known is asked once the mirror turns out to be on (review fix)', async () => {
    let answer: (v: boolean) => void = () => undefined;
    const listeners = new Set<(e: ChatEvent) => void>();
    mirrorSvc.getMirrorAvailability.mockReturnValue(new Promise((r) => { answer = r; }));
    mirrorSvc.getMirrorProfile.mockResolvedValue(null);
    mirrorSvc.requestMirrorReply.mockResolvedValue('done');
    render(
      <ChatContext.Provider value={chatValue({ subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); } })}>
        <MirrorProvider enabled><span /></MirrorProvider>
      </ChatContext.Provider>,
    );
    await act(async () => undefined);
    act(() => listeners.forEach((l) => l({ type: 'sent', message: msg({ id: 'early-1' }) })));
    expect(mirrorSvc.requestMirrorReply).not.toHaveBeenCalled();
    await act(async () => answer(true));
    await waitFor(() => expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledWith('early-1'));
  });

  it('a failed availability check is retried, and the mirror turns on when the retry says so', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mirrorSvc.getMirrorAvailability.mockResolvedValueOnce(null).mockResolvedValueOnce(true);
      // the first profile read fails in the same window; the retry that turns the mirror on reads it again
      mirrorSvc.getMirrorProfile.mockReset()
        .mockRejectedValueOnce(new Error('cold start'))
        .mockResolvedValue({ conversationId: MIRROR_ID, portraitUrl: null, credit: null, gender: 'female' });
      let seen: MirrorContextValue | null = null;
      render(
        <ChatContext.Provider value={chatValue({})}>
          <MirrorProvider enabled>
            <MirrorContext.Consumer>{(v) => { seen = v; return null; }}</MirrorContext.Consumer>
          </MirrorProvider>
        </ChatContext.Provider>,
      );
      await act(async () => undefined);
      expect(seen!.enabled).toBeNull(); // unknown, not off
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      await waitFor(() => expect(seen!.enabled).toBe(true));
      expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(seen!.profile?.gender).toBe('female'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('an availability check that keeps failing settles to off, and a server "off" is never re-asked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mirrorSvc.getMirrorAvailability.mockResolvedValue(null);
      mirrorSvc.getMirrorProfile.mockResolvedValue(null);
      let seen: MirrorContextValue | null = null;
      const view = render(
        <ChatContext.Provider value={chatValue({})}>
          <MirrorProvider enabled>
            <MirrorContext.Consumer>{(v) => { seen = v; return null; }}</MirrorContext.Consumer>
          </MirrorProvider>
        </ChatContext.Provider>,
      );
      for (const ms of [1_000, 3_000, 9_000]) await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      await waitFor(() => expect(seen!.enabled).toBe(false));
      expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalledTimes(4);
      view.unmount();

      mirrorSvc.getMirrorAvailability.mockClear().mockResolvedValue(false);
      render(
        <ChatContext.Provider value={chatValue({})}>
          <MirrorProvider enabled>
            <MirrorContext.Consumer>{(v) => { seen = v; return null; }}</MirrorContext.Consumer>
          </MirrorProvider>
        </ChatContext.Provider>,
      );
      await waitFor(() => expect(seen!.enabled).toBe(false));
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a request that fails after the answer already arrived does not mark the message failed', async () => {
    const { fire, ctx } = setup(true);
    await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
    await act(async () => undefined);
    let fail: (e: Error) => void = () => undefined;
    mirrorSvc.requestMirrorReply.mockReturnValueOnce(new Promise((_, rej) => { fail = rej; }));
    fire({ type: 'sent', message: msg({ id: 'r1' }) });
    await waitFor(() => expect(ctx().statusFor('r1')).toBe('thinking'));
    // the answer arrives live, then the slow request errors out
    fire({ type: 'message', event: { type: 'INSERT', message: msg({ id: 'ans-r1', kind: 'agent', authorId: null, replyToId: 'r1' }) } });
    await act(async () => fail(new Error('gateway timeout')));
    expect(ctx().statusFor('r1')).not.toBe('failed');
  });

  it('a failed status read keeps polling until the job is read', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { fire, resync } = setup(true);
      await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
      await act(async () => undefined);
      mirrorSvc.requestMirrorReply.mockResolvedValueOnce('running');
      mirrorSvc.listMirrorJobs.mockReset()
        .mockRejectedValueOnce(new Error('network'))
        .mockResolvedValue(new Map([['p2', { state: 'done', createdAt: new Date().toISOString() }]]));
      fire({ type: 'sent', message: msg({ id: 'p2' }) });
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(mirrorSvc.listMirrorJobs).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(resync).toHaveBeenCalled());
    } finally {
      vi.useRealTimers();
    }
  });

  it('status reads that keep failing end in failed, not endless polling', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { fire, ctx } = setup(true);
      await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
      await act(async () => undefined);
      mirrorSvc.requestMirrorReply.mockResolvedValueOnce('running');
      mirrorSvc.listMirrorJobs.mockReset().mockRejectedValue(new Error('network'));
      fire({ type: 'sent', message: msg({ id: 'p3' }) });
      await waitFor(() => expect(ctx().statusFor('p3')).toBe('thinking'));
      for (let i = 0; i < 15; i++) await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(ctx().statusFor('p3')).toBe('failed');
      const calls = mirrorSvc.listMirrorJobs.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
      expect(mirrorSvc.listMirrorJobs.mock.calls.length, 'polling stopped').toBe(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a retried job older than the timeout is not called failed while its new attempt runs', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { fire, ctx } = setup(true);
      await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
      await act(async () => undefined);
      mirrorSvc.requestMirrorReply.mockResolvedValueOnce('running');
      // created 10 minutes ago, restarted just now by this request
      const old = new Date(Date.now() - 10 * 60_000).toISOString();
      mirrorSvc.listMirrorJobs.mockReset().mockResolvedValue(new Map([['p4', { state: 'running', createdAt: old }]]));
      fire({ type: 'sent', message: msg({ id: 'p4' }) });
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(ctx().statusFor('p4')).toBe('thinking');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a status read that comes back without the job keeps polling, then ends in failed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { fire, ctx } = setup(true);
      await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
      await act(async () => undefined);
      mirrorSvc.requestMirrorReply.mockResolvedValueOnce('running');
      mirrorSvc.listMirrorJobs.mockReset().mockResolvedValue(new Map());
      fire({ type: 'sent', message: msg({ id: 'p5' }) });
      await act(async () => { await vi.advanceTimersByTimeAsync(40_000); });
      expect(mirrorSvc.listMirrorJobs.mock.calls.length).toBeGreaterThanOrEqual(2);
      for (let i = 0; i < 12; i++) await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(ctx().statusFor('p5')).toBe('failed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks nothing when the server says the mirror is off', async () => {
    const { fire } = setup(false);
    await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
    await act(async () => undefined);
    fire({ type: 'sent', message: msg({ id: 'off-1' }) });
    await act(async () => undefined);
    expect(mirrorSvc.requestMirrorReply).not.toHaveBeenCalled();
  });

  it('shows thinking until the reply arrives, and a capped answer as capped', async () => {
    const { fire, ctx } = setup(true);
    await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
    await act(async () => undefined);
    let finish: (v: string) => void = () => undefined;
    mirrorSvc.requestMirrorReply.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    fire({ type: 'sent', message: msg({ id: 'p1' }) });
    await waitFor(() => expect(ctx().statusFor('p1')).toBe('thinking'));
    fire({ type: 'message', event: { type: 'INSERT', message: msg({ id: 'r1', kind: 'agent', authorId: null, replyToId: 'p1' }) } });
    await waitFor(() => expect(ctx().statusFor('p1')).toBeUndefined());
    await act(async () => finish('done'));

    mirrorSvc.requestMirrorReply.mockResolvedValueOnce('capped');
    fire({ type: 'sent', message: msg({ id: 'p2' }) });
    await waitFor(() => expect(ctx().statusFor('p2')).toBe('capped'));
  });

  it('P1544: a refusal for terms not accepted shows as terms, and nothing retries by itself', async () => {
    const { fire, ctx } = setup(true);
    await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
    await act(async () => undefined);
    mirrorSvc.requestMirrorReply.mockResolvedValueOnce('terms');
    fire({ type: 'sent', message: msg({ id: 'p3' }) });
    await waitFor(() => expect(ctx().statusFor('p3')).toBe('terms'));
    expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledTimes(1);
  });
});

describe('P1544 terms refusal is recoverable from the UI', () => {
  it('a reply refused for terms shows the alert and a Reload button of at least 40px that reloads the page', () => {
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, reload } });
    try {
      wrap(row(msg({ id: 'own-terms' })), chatValue(), mirrorValue({ statusFor: () => 'terms' }));
      const alert = screen.getByTestId('mirror-terms');
      expect(alert).toHaveAttribute('role', 'alert');
      expect(alert).toHaveTextContent('Accept the updated terms to use your mirror agent.');
      const button = within(alert).getByRole('button', { name: 'Reload' });
      expect(button.className).toContain('min-h-10');
      fireEvent.click(button);
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });

  it('CONTROL: a failed reply still shows Try again and no terms alert', () => {
    wrap(row(msg({ id: 'own-failed' })), chatValue(), mirrorValue({ statusFor: () => 'failed' }));
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByTestId('mirror-terms')).not.toBeInTheDocument();
  });

  it('the mirror panel shows the terms alert and Reload when the portrait is refused for terms', () => {
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, reload } });
    try {
      wrap(<MirrorInfoDialog chat={mirrorChat} onRename={vi.fn()} onClose={vi.fn()} />, chatValue(), mirrorValue({ portraitStatus: 'terms' }));
      const alert = screen.getByTestId('mirror-terms');
      expect(alert).toHaveTextContent('Accept the updated terms to use your mirror agent.');
      fireEvent.click(within(alert).getByRole('button', { name: 'Reload' }));
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });

  it('CONTROL: the mirror panel shows no terms alert on an idle portrait', () => {
    wrap(<MirrorInfoDialog chat={mirrorChat} onRename={vi.fn()} onClose={vi.fn()} />, chatValue(), mirrorValue({ portraitStatus: 'idle' }));
    expect(screen.queryByTestId('mirror-terms')).not.toBeInTheDocument();
  });
});


describe('P1554 mirror polish', () => {
  function providerHarness() {
    const listeners = new Set<(e: ChatEvent) => void>();
    mirrorSvc.getMirrorAvailability.mockResolvedValue(true);
    mirrorSvc.getMirrorProfile.mockResolvedValue({ conversationId: MIRROR_ID, portraitUrl: null, credit: null, gender: null });
    mirrorSvc.requestMirrorReply.mockResolvedValue('done');
    mirrorSvc.listMirrorJobs.mockResolvedValue(new Map());
    render(
      <ChatContext.Provider value={chatValue({ subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); } })}>
        <MirrorProvider enabled><span /></MirrorProvider>
      </ChatContext.Provider>,
    );
    return { fire: (e: ChatEvent) => act(() => listeners.forEach((l) => l(e))) };
  }

  it('AC1: a share with no text asks for no reply; a share with a line of text does', async () => {
    const { fire } = providerHarness();
    await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
    await act(async () => undefined);
    fire({ type: 'message', event: { type: 'INSERT', message: msg({ id: 'share-1', body: null, attachmentKind: 'point', attachmentId: 'pt-1' }) } });
    fire({ type: 'sent', message: msg({ id: 'share-2', body: '  ', attachmentKind: 'story', attachmentId: 'st-1' }) });
    await act(async () => undefined);
    expect(mirrorSvc.requestMirrorReply).not.toHaveBeenCalled();
    fire({ type: 'message', event: { type: 'INSERT', message: msg({ id: 'share-3', body: 'what do you make of this?', attachmentKind: 'point', attachmentId: 'pt-1' }) } });
    await waitFor(() => expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledWith('share-3'));
    expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledTimes(1);
  });

  it('AC1 review fix: a Clarify of a shared point with no note still asks for a reply', async () => {
    const { fire } = providerHarness();
    await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
    await act(async () => undefined);
    fire({ type: 'message', event: { type: 'INSERT', message: msg({ id: 'clar-1', kind: 'clarify', body: null, attachmentKind: 'point', attachmentId: 'pt-1' }) } });
    await waitFor(() => expect(mirrorSvc.requestMirrorReply).toHaveBeenCalledWith('clar-1'));
  });

  it('AC1 review fix (server): the quiet rule applies to plain messages only and returns an existing job first', () => {
    const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/20261023170000_p1554_review_fixes.sql'), 'utf8');
    expect(sql).toMatch(/IF v_msg\.kind = 'message' AND v_msg\.attachment_id IS NOT NULL AND btrim\(coalesce\(v_msg\.body, ''\)\) = ''\s+AND NOT EXISTS \(SELECT 1 FROM public\.mirror_jobs j WHERE j\.trigger_message_id = v_msg\.id\) THEN\s+RETURN;/);
    expect(sql.indexOf('RETURN;')).toBeLessThan(sql.indexOf('INSERT INTO public.mirror_jobs'));
    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain("SET search_path = ''");
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.mirror_request_reply(uuid) TO authenticated;');
  });

  it('AC1 (server): the new migration makes no job for a blank-text attachment and keeps the grants', () => {
    const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/20261023160000_p1554_mirror_quiet_shares.sql'), 'utf8');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.mirror_request_reply(p_message uuid)');
    expect(sql).toMatch(/v_msg\.attachment_id IS NOT NULL AND btrim\(coalesce\(v_msg\.body, ''\)\) = ''\s+THEN\s+RETURN;/);
    expect(sql.indexOf('RETURN;')).toBeLessThan(sql.indexOf('INSERT INTO public.mirror_jobs'));
    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain("SET search_path = ''");
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.mirror_request_reply(uuid) FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.mirror_request_reply(uuid) TO authenticated;');
  });

  it('AC2: no mirror answer shows "You decide what fits."', () => {
    wrap(row(msg({ id: 'agent-2', kind: 'agent', authorId: null, body: 'Maybe.' })));
    expect(screen.queryByText(/You decide what fits/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('mirror-reading')).not.toBeInTheDocument();
  });

  it('AC3: the quote is hidden when the answer follows the message it answers, shown for an older one', async () => {
    const answer = msg({ id: 'agent-3', kind: 'agent', authorId: null, body: 'A reading.', replyToId: 'msg-1' });
    const asked = msg({ id: 'msg-1' });
    const withPrev = (prev?: string) => (
      <ul><MessageRow msg={answer} mine={false} viewerId={ME} author={undefined} authors={{}} compact={false} prevMessageId={prev} highlight={false} actions={{ ...actions, getLoaded: (id) => (id === 'msg-1' ? asked : undefined) }} /></ul>
    );
    const view = wrap(withPrev('msg-1'));
    expect(screen.queryByTestId('reply-quote')).not.toBeInTheDocument();
    view.unmount();
    wrap(withPrev('msg-2'));
    expect(await screen.findByTestId('reply-quote')).toBeInTheDocument();
  });

  it('AC3 control: an ordinary (non-agent) reply keeps its quote even when the target is directly above', async () => {
    const reply = msg({ id: 'own-2', replyToId: 'msg-1' });
    wrap(<ul><MessageRow msg={reply} mine viewerId={ME} author={undefined} authors={{}} compact={false} prevMessageId="msg-1" highlight={false} actions={{ ...actions, getLoaded: () => msg({ id: 'msg-1' }) }} /></ul>);
    expect(await screen.findByTestId('reply-quote')).toBeInTheDocument();
  });

  it('AC4: editing an earlier own mirror message (an UPDATE) asks for no new reply', async () => {
    const { fire } = providerHarness();
    await waitFor(() => expect(mirrorSvc.getMirrorAvailability).toHaveBeenCalled());
    await act(async () => undefined);
    fire({ type: 'message', event: { type: 'UPDATE', message: msg({ id: 'old-1', body: 'edited', editedAt: new Date().toISOString() }) } });
    await act(async () => undefined);
    expect(mirrorSvc.requestMirrorReply).not.toHaveBeenCalled();
  });

  it('AC6: the three-dots menu has no Rename for the mirror; the About window has Rename and New portrait, centered', () => {
    const actionsH: HeaderActions = { onBack: vi.fn(), onArchive: vi.fn(), onMarkUnread: vi.fn(), onBlock: vi.fn(), onUnblock: vi.fn(), onRename: vi.fn(), onMirrorInfo: vi.fn() };
    render(<MemoryRouter><ConversationHeader chat={mirrorChat} blocked={false} actions={actionsH} /></MemoryRouter>);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    const menu = screen.getByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: 'Rename' })).not.toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'About Mira' })).toBeInTheDocument(); // CONTROL: the menu did open
  });

  it('AC6: the About window keeps Rename and New portrait, centered, and never says "face"', () => {
    wrap(<MirrorInfoDialog chat={mirrorChat} onRename={vi.fn()} onClose={vi.fn()} />);
    const panel = screen.getByTestId('mirror-info');
    const rename = within(panel).getByRole('button', { name: 'Rename' });
    expect(within(panel).getByRole('button', { name: 'New portrait' })).toBeInTheDocument();
    expect(rename.parentElement!.className).toContain('sm:justify-center');
    expect(rename.parentElement!.className).not.toContain('justify-end');
    expect(panel).not.toHaveTextContent(/new face/i);
  });

  it('AC6: while painting, the overlay says "Painting a new portrait" and is square', () => {
    wrap(<MirrorInfoDialog chat={mirrorChat} onRename={vi.fn()} onClose={vi.fn()} />, chatValue(), mirrorValue({ portraitStatus: 'painting' }));
    const overlay = screen.getByRole('status', { name: 'Painting a new portrait' });
    expect(overlay.className).toContain('rounded-sm');
    expect(overlay.className).not.toContain('rounded-full');
  });

  it('AC7: the mirror avatar is square (disc and ring), not round', () => {
    const { container } = render(<MirrorMark size="list" />);
    const ring = container.firstElementChild as HTMLElement;
    const disc = container.querySelector('[data-testid="mirror-disc"]') as HTMLElement;
    for (const el of [ring, disc]) {
      expect(el.className).toContain('rounded-sm');
      expect(el.className).not.toContain('rounded-full');
    }
  });

  it('AC7: the agent row wears the square mark in the message list', () => {
    wrap(row(msg({ id: 'agent-4', kind: 'agent', authorId: null, body: 'Hi.' })));
    expect(screen.getByTestId('mirror-disc').className).toContain('rounded-sm');
  });
});
