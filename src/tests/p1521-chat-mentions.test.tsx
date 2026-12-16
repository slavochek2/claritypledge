/**
 * P1521: tagging a person. The stored text (tokens) against what the field and a message show, the picker in the real Composer, and the
 * unseen-tag rules of the list. The database half is scripts/test-p1521-chat-mentions.sql.
 */
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const BOB = '11111111-1111-4111-8111-111111111111';
const ensureAuthors = vi.fn();
const markThreadMentions = vi.fn(async () => {});
const markRead = vi.fn(async () => {});
const setViewing = vi.fn();
const call = { screenOpen: false };
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => call }));
vi.mock('@/app/pages/chat/chat-state', () => ({
  useChat: () => ({ resync: vi.fn(), ensureAuthors, markThreadMentions, markRead, setViewing, userId: 'me', authors: { [BOB]: { id: BOB, name: 'Bob', slug: 'bob-x' } } }),
}));

import { Composer } from '@/app/pages/chat/Composer';
import { MentionWords } from '@/app/pages/chat/MentionWords';
import { matchMentions, mentionQuery, type MentionEntry } from '@/app/pages/chat/mention-picker';
import { decodeMentions, editMentions, insertMention, mentionParts, mentionToken, sentPreview } from '@/app/pages/chat/mention-text';
import { CanvasMessageBody } from '@/app/pages/chat/CanvasMessageBody';
import { useConversationRead } from '@/app/pages/chat/use-conversation-read';
import { useThreadMentionsRead } from '@/app/pages/chat/use-thread-mentions-read';
import { listMentions, listTags, threadTagToOpen } from '@/app/pages/chat/unseen-mentions';
import { insertIntoDraft, peekDraft, stashDraft } from '@/app/pages/chat/chat-hooks';
import type { ChatMessageEvent } from '@/app/data/chat-service';
import { isChatUnread, mapMessageRow, type ChatMessageRow, type ChatSummary } from '@/app/data/chat-mappers';

const LEE = '22222222-2222-4222-8222-222222222222';
const entry = (id: string, name: string, slug: string): MentionEntry => ({ id, label: name, detail: `@${slug}`, mark: null, keywords: [slug], person: { id, name } });
const people = [entry(BOB, 'Bob', 'bob-x'), entry(LEE, 'José Bob Lee', 'pepe')];
const bob = mentionToken(BOB, 'Bob');

describe('the stored text', () => {
  it('shows the name, never the token', () => {
    expect(decodeMentions(`hi ${bob}!`)).toEqual({ text: 'hi @Bob!', spans: [{ start: 3, end: 7, id: BOB, name: 'Bob' }] });
  });
  it('keeps a tag when the words around it change, and drops one that is cut into or typed on', () => {
    expect(editMentions(`hi ${bob} ok`, 'well, hi @Bob ok')).toBe(`well, hi ${bob} ok`);
    expect(editMentions(`hi ${bob} ok`, 'hi @Bob ok then')).toBe(`hi ${bob} ok then`);
    expect(editMentions(`hi ${bob} ok`, 'hi @Bo ok')).toBe('hi @Bo ok');
    expect(editMentions(`hi ${bob}`, 'hi @Bobby')).toBe('hi @Bobby');
    expect(editMentions(`hi ${bob}`, 'hi @Bob,')).toBe(`hi ${bob},`);
  });
  it('picking replaces the typed query, keeps earlier and later tags, and says where the caret goes', () => {
    const lee = mentionToken(LEE, 'Lee');
    const r = insertMention(`${bob} @jo and ${lee}`, 5, 8, { id: LEE, name: 'Lee' });
    expect(r.value).toBe(`${bob} ${lee} and ${lee}`);
    expect(r.caret).toBe(10);
  });
  it('a name holding the token\'s own marks cannot break it', () => {
    expect(decodeMentions(mentionToken(BOB, 'A|B> <C')).text).toBe('@A B C');
  });
  it('of two people with one name, deleting the first keeps the second', () => {
    const ann1 = mentionToken(BOB, 'Ann'), ann2 = mentionToken(LEE, 'Ann');
    expect(editMentions(`${ann1} ${ann2} x`, '@Ann x', 0)).toBe(`${ann2} x`);
    expect(editMentions(`${ann1} ${ann2} x`, '@Ann x', 5)).toBe(`${ann1} x`);
  });
  it('a long name is never cut through a character', () => {
    expect(decodeMentions(mentionToken(BOB, 'a' + '😀'.repeat(150))).spans).toHaveLength(1);
    expect(mentionToken(BOB, 'a' + '😀'.repeat(150))).not.toMatch(/[\uD800-\uDBFF]>/);
  });
  it('a message being sent shows words and chips at the server\'s positions (an emoji is one character)', () => {
    expect(sentPreview(`😀 ${bob}`)).toEqual({ body: '😀 @Bob', mentions: [{ id: BOB, name: 'Bob', at: 2 }] });
  });
  it('cuts a body at its tags and ignores an entry that does not match the words', () => {
    expect(mentionParts('😀 @Bob hi', [{ id: BOB, name: 'Bob', at: 2 }]).map((p) => ('text' in p ? p.text : p.mention.id))).toEqual(['😀 ', BOB, ' hi']);
    expect(mentionParts('hi @Bob', [{ id: BOB, name: 'Bob', at: 0 }])).toEqual([{ text: 'hi @Bob' }]);
  });
  it('a tag inside a markdown link stays as typed, so the link does too', () => {
    const body = '[Ask @Bob](https://example.com) @Bob';
    expect(mentionParts(body, [{ id: BOB, name: 'Bob', at: 5 }, { id: BOB, name: 'Bob', at: 32 }])).toEqual([{ text: '[Ask @Bob](https://example.com) ' }, { mention: { id: BOB, name: 'Bob', at: 32 } }]);
  });
  it('dictated words go into a stored draft without breaking its tag', () => {
    stashDraft('p1521-dict', `${bob} hello`);
    expect(insertIntoDraft('p1521-dict', 'there', 10)).toBe(true);
    expect(peekDraft('p1521-dict').startsWith(bob)).toBe(true);
    expect(decodeMentions(peekDraft('p1521-dict')).text).toMatch(/^@Bob hello there/);
  });
});

describe('matching', () => {
  const ids = (q: string) => matchMentions(people, q).map((e) => e.id);
  it('finds a person by any word of the name, across words, by handle, and without accents', () => {
    expect(ids('')).toEqual([BOB, LEE]);
    expect(ids('lee')).toEqual([LEE]);
    expect(ids('bob l')).toEqual([LEE]);
    expect(ids('jose')).toEqual([LEE]);
    expect(ids('pep')).toEqual([LEE]);
    expect(ids('ob')).toEqual([]);
  });
  it('an @ inside a word (an email address) is not a query', () => {
    expect(mentionQuery('me@bob', 6)).toBeNull();
    expect(mentionQuery('hi @bob l', 9)).toBe('bob l');
    expect(mentionQuery('hi @bob ', 8)).toBeNull();
  });
});

describe('the composer', () => {
  const onSend = vi.fn();
  const onStart = vi.fn();
  const field = () => screen.getByRole('textbox') as HTMLTextAreaElement;
  const type = (value: string) => {
    fireEvent.change(field(), { target: { value, selectionStart: value.length } });
  };
  let n = 0;
  const show = () => render(<MemoryRouter><Composer draftKey={`p1521-${n++}`} placeholder="Message" onSend={onSend} mentions={people} onMentionStart={onStart} /></MemoryRouter>);
  beforeEach(() => vi.clearAllMocks());

  it('asks for the people only once an @ is typed', () => {
    show();
    type('hello');
    expect(onStart).not.toHaveBeenCalled();
    type('hello @');
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('Enter picks: the field shows the name, Send carries the token, and the next Enter does not pick again', async () => {
    show();
    type('hi @bob');
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true }); // a new line, not a pick
    expect(field().value).toBe('hi @bob');
    fireEvent.keyDown(field(), { key: 'Enter' });
    await act(async () => { await new Promise((r) => requestAnimationFrame(r)); });
    expect(field().value).toBe('hi @Bob ');
    type('hi @Bob');
    expect(screen.queryByTestId('mention-picker')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).toHaveBeenCalledWith(`hi ${bob}`, null);
    expect(field().value).toBe('');
  });

  it('while the people are being read, Enter waits; Send and Escape still work', () => {
    const key = `p1521-load-${n++}`;
    const ui = (mentions: MentionEntry[], loading: boolean) => <MemoryRouter><Composer draftKey={key} placeholder="Message" onSend={onSend} mentions={mentions} mentionsLoading={loading} /></MemoryRouter>;
    const { rerender } = render(ui([], true));
    type('@bob');
    expect(screen.getByTestId('mention-loading')).toBeInTheDocument();
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
    rerender(ui(people, false));
    expect(screen.getAllByRole('option')).toHaveLength(2);
    // The list is read again and is shorter: the first row is the active one, so Enter never goes nowhere.
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    rerender(ui(people.slice(0, 1), false));
    expect(screen.getByRole('option')).toHaveAttribute('aria-selected', 'true');
    rerender(ui([], true));
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(screen.queryByTestId('mention-loading')).not.toBeInTheDocument();
  });

  it('a send that fails gives the words back with the tag still in them', async () => {
    onSend.mockResolvedValueOnce(false);
    show();
    type('@bob');
    fireEvent.click(screen.getAllByRole('option')[0]!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })); await Promise.resolve(); });
    expect(field().value).toBe('@Bob ');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).toHaveBeenLastCalledWith(bob, null);
  });

  it('leaves room for the tokens in the 4000 characters', () => {
    show();
    type('@bob');
    fireEvent.click(screen.getAllByRole('option')[0]!);
    expect(field().maxLength).toBe(4000 - (bob.length - '@Bob'.length));
  });
});

describe('a message', () => {
  it('draws the tag as a link to the profile and links the words around it', () => {
    render(<MemoryRouter><p><MentionWords text="@Bob see https://example.com" mentions={[{ id: BOB, name: 'Bob', at: 0 }]} /></p></MemoryRouter>);
    expect(screen.getByTestId('mention-chip')).toHaveAttribute('href', expect.stringContaining('bob-x'));
    expect(screen.getByRole('link', { name: 'https://example.com' })).toBeInTheDocument();
    expect(ensureAuthors).toHaveBeenCalledWith([BOB]);
  });
  it('a canvas message keeps both its box chips and its person chips', () => {
    render(<MemoryRouter><p><CanvasMessageBody body="@Bob see [Problem]" boxRefs={['canvas:problem']} agent={false} mentions={[{ id: BOB, name: 'Bob', at: 0 }]} /></p></MemoryRouter>);
    expect(screen.getByTestId('mention-chip')).toBeInTheDocument();
    expect(screen.getByTestId('message-box-chip')).toHaveTextContent('Problem');
  });
  it('a malformed mentions value maps to none, and a deleted message has none', () => {
    const row = { id: 'm', created_at: '', body: 'x', deleted_at: null, mentions: [{ id: BOB }, 3] } as unknown as ChatMessageRow;
    expect(mapMessageRow(row).mentions).toBeNull();
    expect(mapMessageRow({ ...row, deleted_at: 'now', mentions: [{ id: BOB, name: 'Bob', at: 0 }] }).mentions).toBeNull();
  });
});

describe('the list', () => {
  const chat = (id: string, unseenMentions?: ChatSummary['unseenMentions']) => ({ conversationId: id, unreadCount: 0, manualUnread: false, unseenMentions }) as ChatSummary;
  const tag = { messageId: 'm1', threadRootId: null };
  it('an unseen tag makes the chat unread; a failed read keeps what was shown', () => {
    expect(isChatUnread(chat('a', [tag]))).toBe(true);
    expect(listTags([chat('a')], new Map([['a', [tag]]]), [])[0]!.unseenMentions).toEqual([tag]);
    expect(listTags([chat('a')], null, [chat('a', [tag])])[0]!.unseenMentions).toEqual([tag]);
    expect(listTags([chat('a')], new Map(), [chat('a', [tag])])[0]!.unseenMentions).toBeUndefined();
    expect(listTags([chat('a', [tag])], new Map(), [])[0]!.unseenMentions).toBeUndefined(); // a late answer on the rows already shown
  });
  it('a thread event matters only when it tags me, or changes a message that did', () => {
    const ev = (type: 'INSERT' | 'UPDATE', id: string, mentions: { id: string; name: string; at: number }[] | null, authorId = 'x') => ({ type, message: { id, authorId, mentions } }) as unknown as ChatMessageEvent;
    const me = [{ id: 'me', name: 'Me', at: 0 }];
    expect(listMentions(ev('INSERT', 'm', me), 'me', [])).toBe(true);
    expect(listMentions(ev('INSERT', 'm', me, 'me'), 'me', [])).toBe(false);
    expect(listMentions(ev('INSERT', 'm', [{ id: BOB, name: 'Bob', at: 0 }]), 'me', [])).toBe(false);
    expect(listMentions(ev('UPDATE', 'm1', null), 'me', [chat('a', [tag])])).toBe(true);
    expect(listMentions(ev('UPDATE', 'm9', null), 'me', [chat('a', [tag])])).toBe(false);
  });
  it('a row opens the tagged message only when every unseen tag is inside a thread', () => {
    const inThread = { messageId: 'm2', threadRootId: 'r' };
    expect(threadTagToOpen(chat('a', [inThread]))).toEqual({ rootId: 'r', messageId: 'm2' });
    expect(threadTagToOpen(chat('a', [tag, inThread]))).toBeUndefined();
    expect(threadTagToOpen(chat('a'))).toBeUndefined();
  });
});

describe('marking tags as seen', () => {
  const conv = (...ids: string[]) => ({ status: 'ready', server: ids.map((id) => ({ id, createdAt: '2026-01-01T00:00:00Z' })) }) as unknown as Parameters<typeof useThreadMentionsRead>[2];
  const inThread = (...ids: string[]) => ids.map((messageId) => ({ messageId, threadRootId: 'r' }));
  const chat = (unseenMentions: ChatSummary['unseenMentions']) => ({ conversationId: 'c', unreadCount: 0, manualUnread: false, lastMessage: null, unseenMentions }) as unknown as ChatSummary;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    call.screenOpen = false;
  });
  afterEach(() => void vi.useRealTimers());

  it('an open thread marks its tags up to the first one it has not loaded', () => {
    renderHook(() => useThreadMentionsRead(chat(inThread('a', 'b', 'old', 'z')), 'r', conv('a', 'b', 'z')));
    expect(markThreadMentions).toHaveBeenCalledWith('c', 'r', 'b');
    vi.clearAllMocks();
    renderHook(() => useThreadMentionsRead(chat(inThread('old', 'z')), 'r', conv('z')));
    expect(markThreadMentions).not.toHaveBeenCalled();
  });
  it('a failed mark is tried again when the tag comes back, three times at most', () => {
    const { rerender } = renderHook(({ c }) => useThreadMentionsRead(c, 'r', conv('a')), { initialProps: { c: chat(inThread('a')) } });
    const back = () => { rerender({ c: chat([]) }); rerender({ c: chat(inThread('a')) }); };
    expect(markThreadMentions).toHaveBeenCalledTimes(1);
    back();
    vi.advanceTimersByTime(2_900);
    expect(markThreadMentions).toHaveBeenCalledTimes(1); // not at once
    vi.advanceTimersByTime(2_200);
    expect(markThreadMentions).toHaveBeenCalledTimes(2);
    back();
    vi.advanceTimersByTime(20_000);
    expect(markThreadMentions).toHaveBeenCalledTimes(3);
    back();
    vi.advanceTimersByTime(600_000);
    expect(markThreadMentions).toHaveBeenCalledTimes(3);
  });
  it('a call screen over the page stops it, except in the call screen\'s own thread', () => {
    call.screenOpen = true;
    renderHook(() => useThreadMentionsRead(chat(inThread('a')), 'r', conv('a')));
    expect(markThreadMentions).not.toHaveBeenCalled();
    renderHook(() => useThreadMentionsRead(chat(inThread('a')), 'r', conv('a'), true));
    expect(markThreadMentions).toHaveBeenCalledTimes(1);
  });
  it('the chat is read for a tag alone, and not for a tag inside a thread', () => {
    renderHook(() => useConversationRead(chat(inThread('a')), conv('a'), true));
    expect(markRead).not.toHaveBeenCalled();
    const { rerender } = renderHook(({ c }) => useConversationRead(c, conv('a'), true), { initialProps: { c: chat([{ messageId: 'a', threadRootId: null }]) } });
    for (let i = 0; i < 5; i++) {
      rerender({ c: chat([]) });
      rerender({ c: chat([{ messageId: 'a', threadRootId: null }]) });
      vi.advanceTimersByTime(60_000);
    }
    expect(markRead).toHaveBeenCalledTimes(3);
  });
});
