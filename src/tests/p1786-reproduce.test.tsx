/**
 * P1786: a search jump whose ensureLoaded resolves before the paged-in row is on screen (React renders the hook's
 * setState in a later task; a due frame can run first) must still land on the row, not give up after one frame.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@/app/data/chat-mappers';

const toastFn = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastFn }));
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
const conv = (messages: ChatMessage[], ensureLoaded: Conv['ensureLoaded']) => ({
  status: 'ready', messages, server: messages, stats: new Map(), hasMore: false, loadingEarlier: false, loadEarlier: vi.fn(async () => 0), ensureLoaded,
  lookup: vi.fn(), getLoaded: (id: string) => messages.find((m) => m.id === id), syncVersion: 0, retrySend: vi.fn(), discard: vi.fn(), edit: vi.fn(), reload: vi.fn(),
}) as unknown as Conv;
const list = (c: Conv, targetId = 'old-1') => <MessageList conv={c} actions={{} as never} viewerId={ME} authors={{}} label="Messages" targetId={targetId} empty={null} />;

const scrolled = vi.fn();
beforeEach(() => {
  toastFn.mockClear();
  scrolled.mockClear();
  Element.prototype.scrollIntoView = function (this: Element) { scrolled(this.getAttribute('data-msg')); } as typeof Element.prototype.scrollIntoView;
});
afterEach(cleanup);

it('a jump lands on the paged-in row even when the row renders a few frames after ensureLoaded resolves', async () => {
  let messages = [row('m3', 3), row('m4', 4)];
  const ensureLoaded = vi.fn(async (id: string) => { messages = [row('old-1', 1), ...messages]; return id === 'old-1'; });
  const view = render(list(conv(messages, ensureLoaded)));
  await waitFor(() => expect(ensureLoaded).toHaveBeenCalledWith('old-1'));
  await new Promise((r) => setTimeout(r, 50)); // the render lands after the frame jumpTo waited for
  view.rerender(list(conv(messages, ensureLoaded)));
  await waitFor(() => expect(scrolled).toHaveBeenCalledWith('old-1'));
  expect(toastFn).not.toHaveBeenCalled();
});

it('a newer jump wins: the older one, still waiting for its row, does not scroll to it when it renders', async () => {
  let messages = [row('m3', 3), row('m4', 4)];
  const ensureLoaded = vi.fn(async (id: string) => { messages = [row('old-1', 1), ...messages]; return id === 'old-1'; });
  const view = render(list(conv(messages, ensureLoaded)));
  await waitFor(() => expect(ensureLoaded).toHaveBeenCalledWith('old-1'));
  view.rerender(list(conv([row('m3', 3), row('m4', 4)], ensureLoaded), 'm4')); // the reader jumps elsewhere first
  await waitFor(() => expect(scrolled).toHaveBeenCalledWith('m4'));
  view.rerender(list(conv(messages, ensureLoaded), 'm4')); // the older jump's row lands now
  await new Promise((r) => setTimeout(r, 100));
  expect(scrolled).not.toHaveBeenCalledWith('old-1');
});

it('a row that never renders: the jump gives up after its wait, with no scroll and no false "not found"', async () => {
  const ensureLoaded = vi.fn(async () => true);
  render(list(conv([row('m3', 3)], ensureLoaded)));
  await waitFor(() => expect(ensureLoaded).toHaveBeenCalledWith('old-1'));
  await new Promise((r) => setTimeout(r, 800));
  expect(scrolled).not.toHaveBeenCalled();
  expect(toastFn).not.toHaveBeenCalled();
});

it('going to the newest message ends a jump still waiting for its row', async () => {
  let messages = [row('m3', 3), row('m4', 4)];
  const ensureLoaded = vi.fn(async (id: string) => { messages = [row('old-1', 1), ...messages]; return id === 'old-1'; });
  const view = render(list(conv(messages, ensureLoaded)));
  await waitFor(() => expect(ensureLoaded).toHaveBeenCalledWith('old-1'));
  const el = screen.getByTestId('message-scroller');
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => 1000 });
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 100 });
  let top = 0;
  Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { top = v; } });
  fireEvent.scroll(el);
  fireEvent.click(await screen.findByTestId('jump-down')); // the reader goes to the newest message
  view.rerender(list(conv(messages, ensureLoaded))); // the older jump's row lands now
  await new Promise((r) => setTimeout(r, 100));
  expect(scrolled).not.toHaveBeenCalledWith('old-1');
});

it('under StrictMode (as main.tsx renders the app) a jump on mount still lands', async () => {
  let messages = [row('m3', 3), row('m4', 4)];
  const ensureLoaded = vi.fn(async (id: string) => { messages = [row('old-1', 1), ...messages]; return id === 'old-1'; });
  const view = render(<StrictMode>{list(conv(messages, ensureLoaded))}</StrictMode>);
  await waitFor(() => expect(ensureLoaded).toHaveBeenCalledWith('old-1'));
  view.rerender(<StrictMode>{list(conv(messages, ensureLoaded))}</StrictMode>);
  await waitFor(() => expect(scrolled).toHaveBeenCalledWith('old-1'));
});

it('a list closed while its jump is still looking up the message reports nothing afterwards', async () => {
  let finish: (found: boolean) => void = () => {};
  const ensureLoaded = vi.fn(() => new Promise<boolean>((r) => { finish = r; }));
  const view = render(list(conv([row('m3', 3)], ensureLoaded)));
  await waitFor(() => expect(ensureLoaded).toHaveBeenCalledWith('old-1'));
  view.unmount();
  finish(false);
  await new Promise((r) => setTimeout(r, 20));
  expect(toastFn).not.toHaveBeenCalled();
});
