/**
 * P1857 round 7, review round 7: "Open meeting chat" for a card inside a thread opened the thread at its newest reply, with no focus on the
 * card. The focus now carries the card's thread: the thread's list opens on it, and Meeting chat's own list does not.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { focusCallChatCard, useCallChatFocus } from '@/app/pages/chat/call/call-chat-focus';

afterEach(() => { act(() => focusCallChatCard(null)); });

describe('P1857 round 7: the card a call opens Meeting chat on', () => {
  it('a card in a thread is the focus of that thread only', () => {
    const chat = renderHook(() => useCallChatFocus());
    const thread = renderHook(() => useCallChatFocus('root-1'));
    const other = renderHook(() => useCallChatFocus('root-2'));
    act(() => focusCallChatCard('m-1', 'root-1'));
    expect(thread.result.current).toBe('m-1');
    expect(chat.result.current).toBeNull();
    expect(other.result.current).toBeNull();
  });

  it('a card in the chat itself is the chat list\'s focus, no thread\'s', () => {
    const chat = renderHook(() => useCallChatFocus());
    const thread = renderHook(() => useCallChatFocus('root-1'));
    act(() => focusCallChatCard('m-2'));
    expect(chat.result.current).toBe('m-2');
    expect(thread.result.current).toBeNull();
  });
});
