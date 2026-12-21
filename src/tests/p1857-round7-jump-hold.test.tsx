/**
 * P1857 round 7's walk (D98): "Open meeting chat" jumped to the published story's card, and the cards above it then finished loading. The
 * list has the browser's scroll anchoring off (it keeps the reader's place itself), so as they grew the card was pushed below the view.
 * Now a jump keeps its message where it put it while the content resizes, until the reader moves the list (wheel, touch, a press, a key)
 * or HOLD_MS passes.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@/app/data/chat-mappers';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/app/pages/chat/MessageRow', () => ({ MessageRow: ({ msg }: { msg: ChatMessage }) => <li data-msg={msg.id}>{msg.body}</li> }));

import { MessageList } from '@/app/pages/chat/MessageList';
import type { useConversationMessages } from '@/app/pages/chat/use-conversation';

type Conv = ReturnType<typeof useConversationMessages>;
const ME = 'user-id-1234';
const row = (id: string, n: number) => ({
  id, conversationId: 'conv-id-1234', authorId: ME, body: id, createdAt: new Date(Date.UTC(2026, 0, 1, 10, 0, n)).toISOString(), editedAt: null,
  deletedAt: null, isDeleted: false, replyToId: null, threadRootId: null, forwardedFromMessageId: null, forwardAuthorId: null, forwardSnapshot: null,
  kind: 'message', attachmentKind: null, attachmentId: null, clientId: null, contextConversationId: null,
}) as unknown as ChatMessage;
const rows = [row('m1', 1), row('card', 2), row('m3', 3)];
const conv = {
  status: 'ready', messages: rows, server: rows, stats: new Map(), hasMore: false, loadingEarlier: false, loadEarlier: vi.fn(async () => 0),
  ensureLoaded: vi.fn(async () => true), lookup: vi.fn(), getLoaded: (id: string) => rows.find((m) => m.id === id), syncVersion: 0,
  retrySend: vi.fn(), discard: vi.fn(), edit: vi.fn(), reload: vi.fn(),
} as unknown as Conv;

let resized: (() => void)[] = [];
let cardTop = 0; // where the card sits below the top of the list
let top = 0; // the list's scrollTop
let writes: number[] = [];

beforeEach(() => {
  resized = [];
  writes = [];
  top = 0;
  cardTop = 40;
  vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { resized.push(cb); } observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  // the card's place moves with the list: what is above it, less how far the list is scrolled
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const t = this.getAttribute('data-msg') === 'card' ? cardTop - top : 0;
    return { top: t, bottom: t + 20, left: 0, right: 0, width: 0, height: 20, x: 0, y: t, toJSON: () => ({}) } as DOMRect;
  } as typeof Element.prototype.getBoundingClientRect;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function jumped() {
  render(<MessageList conv={conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="card" empty={null} />);
  const el = screen.getByTestId('message-scroller');
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => 5000 });
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 500 });
  Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { writes.push(v); top = v; } });
  await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
  writes = [];
  return el;
}
const growAbove = (px: number) => { cardTop += px; for (const cb of resized) cb(); };

describe('P1857 round 7 (D98): a jump keeps its message in view while the content above it loads', () => {
  it('the cards above grow by 300px: the list follows, and the card stays where the jump put it', async () => {
    await jumped();
    growAbove(300);
    expect(writes).toEqual([300]);
    growAbove(-50); // and a card that shrinks
    expect(writes).toEqual([300, 250]);
  });

  it.each(['wheel', 'touchmove'])('the reader moving the list (%s) ends the hold: nothing is moved for them', async (kind) => {
    const el = await jumped();
    fireEvent(el, new Event(kind));
    growAbove(300);
    expect(writes).toEqual([]);
  });

  it('review round 7: a jump that lands near the bottom is held, not pinned to the bottom when the cards above grow', async () => {
    Element.prototype.scrollIntoView = vi.fn(() => { top = 4450; }); // 50px short of the bottom (5000 - 500)
    const el = await jumped();
    fireEvent.scroll(el); // the jump's own scroll: near the bottom, which used to make the list follow the bottom
    growAbove(300);
    expect(writes).toEqual([4750]);
  });

  it('review round 7: a new message from someone else during a near-bottom hold is counted, not followed down', async () => {
    Element.prototype.scrollIntoView = vi.fn(() => { top = 4450; });
    const view = render(<MessageList conv={conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="card" empty={null} />);
    const el = screen.getByTestId('message-scroller');
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => 5000 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { writes.push(v); top = v; } });
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    fireEvent.scroll(el);
    writes = [];
    const next = [...rows, { ...row('m4', 4), authorId: 'user-id-5678' } as ChatMessage];
    view.rerender(<MessageList conv={{ ...conv, messages: next, server: next } as Conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="card" empty={null} />);
    expect(writes).toEqual([]);
    expect(screen.getByRole('button', { name: /Jump to the newest message, 1 new/ })).toBeInTheDocument();
  });

  it('review round 8: your own new message during a hold is followed, and the hold ends', async () => {
    const view = render(<MessageList conv={conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="card" empty={null} />);
    const el = screen.getByTestId('message-scroller');
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => 5000 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { writes.push(v); top = v; } });
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    writes = [];
    const next = [...rows, row('mine', 4)];
    view.rerender(<MessageList conv={{ ...conv, messages: next, server: next } as Conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="card" empty={null} />);
    expect(writes).toEqual([5000]);
    growAbove(300); // the old card is no longer held where the jump put it
    expect(writes.slice(1).every((w) => w === 5000)).toBe(true);
  });

  it('review round 8: a press or a key on a card\'s own button keeps the hold; a press on the list itself or a scroll key ends it', async () => {
    const el = await jumped();
    const card = el.querySelector('[data-msg="card"]')!;
    const button = card.appendChild(document.createElement('button'));
    fireEvent.pointerDown(button);
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.keyDown(button, { key: ' ' });
    fireEvent.touchStart(button);
    growAbove(300);
    expect(writes).toEqual([300]);
    fireEvent.keyDown(el, { key: 'PageDown' });
    growAbove(300);
    expect(writes).toEqual([300]);
  });

  it('review round 8: a press on the list\'s scrollbar ends the hold', async () => {
    const el = await jumped();
    fireEvent.pointerDown(el);
    growAbove(300);
    expect(writes).toEqual([]);
  });

  it('review round 9: Page Down from a card\'s button moves the list and ends the hold; Space on it presses the button', async () => {
    const el = await jumped();
    const button = el.querySelector('[data-msg="card"]')!.appendChild(document.createElement('button'));
    fireEvent.keyDown(button, { key: ' ' });
    growAbove(300);
    expect(writes).toEqual([300]);
    fireEvent.keyDown(button, { key: 'PageDown' });
    growAbove(300);
    expect(writes).toEqual([300]);
  });

  it('review round 9: a hold that ran out at the bottom follows a new message again, with no scroll in between', async () => {
    Element.prototype.scrollIntoView = vi.fn(() => { top = 4450; });
    const view = render(<MessageList conv={conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="card" empty={null} />);
    const el = screen.getByTestId('message-scroller');
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => 5000 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { writes.push(v); top = v; } });
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    fireEvent.scroll(el);
    writes = [];
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    const next = [...rows, { ...row('m4', 4), authorId: 'user-id-5678' } as ChatMessage];
    view.rerender(<MessageList conv={{ ...conv, messages: next, server: next } as Conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="card" empty={null} />);
    expect(writes).toEqual([5000]);
  });

  it('review round 10: growth below the held message during the hold counts: an expired hold well above the bottom does not follow', async () => {
    Element.prototype.scrollIntoView = vi.fn(() => { top = 4450; });
    let height = 5000;
    const view = render(<MessageList conv={conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="card" empty={null} />);
    const el = screen.getByTestId('message-scroller');
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { writes.push(v); top = v; } });
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    fireEvent.scroll(el);
    height = 5300; // a card below the held one grows: the held one does not move, the bottom is now 350px away
    for (const cb of resized) cb();
    writes = [];
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    const next = [...rows, { ...row('m4', 4), authorId: 'user-id-5678' } as ChatMessage];
    view.rerender(<MessageList conv={{ ...conv, messages: next, server: next } as Conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="card" empty={null} />);
    expect(writes).toEqual([]);
  });

  it('review round 10: arrow keys in any editable element keep the hold', async () => {
    const el = await jumped();
    const box = el.querySelector('[data-msg="card"]')!.appendChild(document.createElement('div'));
    box.setAttribute('contenteditable', '');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    growAbove(300);
    expect(writes).toEqual([300]);
  });

  it('review round 11: Space on a link scrolls the list and ends the hold; a key a control inside took, or an arrow in a combobox, keeps it', async () => {
    const el = await jumped();
    const card = el.querySelector('[data-msg="card"]')!;
    const combo = card.appendChild(document.createElement('div'));
    combo.setAttribute('role', 'combobox');
    combo.tabIndex = 0;
    fireEvent.keyDown(combo, { key: 'ArrowDown' });
    const taken = card.appendChild(document.createElement('div'));
    taken.tabIndex = 0;
    taken.addEventListener('keydown', (e) => e.preventDefault());
    fireEvent.keyDown(taken, { key: 'PageDown' });
    growAbove(300);
    expect(writes).toEqual([300]);
    const link = card.appendChild(document.createElement('a'));
    link.href = 'https://example.com/';
    fireEvent.keyDown(link, { key: ' ' });
    growAbove(300);
    expect(writes).toEqual([300]);
  });

  it('review round 12: after an earlier page goes in above, the hold keeps the card where the jump put it, whatever else changed meanwhile', async () => {
    let height = 5000;
    const view = render(<MessageList conv={conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="card" empty={null} />);
    const el = screen.getByTestId('message-scroller');
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { writes.push(v); top = v; } });
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    for (const cb of resized) cb(); // the list measured at its real height
    writes = [];
    height = 6000;
    cardTop += 1030; // the page is 1000px, and a name above the card filled in meanwhile (30px more); a card below grew too (in the height)
    const more = [row('m0', 0), ...rows];
    view.rerender(<MessageList conv={{ ...conv, messages: more, server: more } as Conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="card" empty={null} />);
    expect(writes).toEqual([1030]); // the card back at 40px, not where the page's height alone (1000) would have put it
    for (const cb of resized) cb(); // a later resize moves nothing
    expect(writes).toEqual([1030]);
  });

  it('review round 12: Space on a summary and arrows on a video keep the hold', async () => {
    const el = await jumped();
    const card = el.querySelector('[data-msg="card"]')!;
    fireEvent.keyDown(card.appendChild(document.createElement('summary')), { key: ' ' });
    fireEvent.keyDown(card.appendChild(document.createElement('video')), { key: 'ArrowDown' });
    growAbove(300);
    expect(writes).toEqual([300]);
  });

  /** A jump paging back for 'old'; meanwhile the reader scrolls, or a message arrives: sent by the reader (a local row), posted by the app
   *  in the reader's name (a server row with their id, such as a listening request's line), or by someone else. */
  async function pagingJump(scrollFirst: boolean | 'own' | 'mine-posted' | 'other') {
    let finish: (v: boolean) => void = () => undefined;
    const paging = { ...conv, ensureLoaded: vi.fn(() => new Promise<boolean>((r) => { finish = r; })), getLoaded: () => undefined } as unknown as Conv;
    const view = render(<MessageList conv={paging} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="old" empty={null} />);
    await waitFor(() => expect(paging.ensureLoaded).toHaveBeenCalledWith('old'));
    if (scrollFirst === true) fireEvent.wheel(screen.getByTestId('message-scroller'));
    const local = { localId: 'local-1', pending: true, failed: false, input: {} };
    const sent = typeof scrollFirst === 'string'
      ? [{ ...row('m4', 4), authorId: scrollFirst === 'other' ? 'user-id-5678' : ME, ...(scrollFirst === 'own' ? local : {}) } as ChatMessage]
      : [];
    if (sent.length) {
      const now = [...rows, ...sent];
      view.rerender(<MessageList conv={{ ...paging, messages: now, server: now } as Conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="old" empty={null} />);
    }
    const more = [row('old', 0), ...rows, ...sent];
    view.rerender(<MessageList conv={{ ...paging, messages: more, server: more } as Conv} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId="old" empty={null} />);
    await act(async () => { finish(true); await new Promise((r) => setTimeout(r, 50)); });
  }

  it('review round 12: your own send while a jump still pages back ends the jump; someone else\'s message does not', async () => {
    await pagingJump('own');
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    cleanup();
    await pagingJump('other');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('a line the app posts in your name (not a send from this list) does not end a jump still paging back', async () => {
    await pagingJump('mine-posted');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('review round 9: a jump still paging back for its message lands when the reader leaves the list alone', async () => {
    await pagingJump(false);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('review round 9: the reader scrolling while the jump pages back cancels it: the list is not yanked to the message', async () => {
    await pagingJump(true);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('after HOLD_MS the list behaves as before', async () => {
    const now = Date.now();
    await jumped();
    vi.spyOn(Date, 'now').mockReturnValue(now + 60_000); // well past HOLD_MS (6 s) from the jump
    growAbove(300);
    expect(writes).toEqual([]);
  });
});
