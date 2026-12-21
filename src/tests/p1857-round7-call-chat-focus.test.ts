/**
 * P1857 round 7, review round 7: "Open meeting chat" for a card inside a thread opened the thread at its newest reply, with no focus on the
 * card. The focus now carries the card's thread: the thread's list opens on it, and Meeting chat's own list does not.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusCallChatCard, useCallChatFocus } from '@/app/pages/chat/call/call-chat-focus';
import { PUBLISHED_WAIT_MS } from '@/app/pages/chat/published-cards';

afterEach(() => { act(() => focusCallChatCard('conv-1', null)); });

describe('P1857 round 7: the card a call opens Meeting chat on', () => {
  it('review round 11: a focus ends by itself after the wait, and its readers hear it', () => {
    vi.useFakeTimers();
    try {
      const chat = renderHook(() => useCallChatFocus('conv-1'));
      act(() => focusCallChatCard('conv-1', 'm-9'));
      expect(chat.result.current).toBe('m-9');
      act(() => { vi.advanceTimersByTime(PUBLISHED_WAIT_MS - 1); });
      expect(chat.result.current).toBe('m-9');
      act(() => { vi.advanceTimersByTime(1); });
      expect(chat.result.current).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('a card in a thread is the focus of that thread only', () => {
    const chat = renderHook(() => useCallChatFocus('conv-1'));
    const thread = renderHook(() => useCallChatFocus('conv-1', 'root-1'));
    const other = renderHook(() => useCallChatFocus('conv-1', 'root-2'));
    act(() => focusCallChatCard('conv-1', 'm-1', 'root-1'));
    expect(thread.result.current).toBe('m-1');
    expect(chat.result.current).toBeNull();
    expect(other.result.current).toBeNull();
  });

  it('a card in the chat itself is the chat list\'s focus, no thread\'s', () => {
    const chat = renderHook(() => useCallChatFocus('conv-1'));
    const thread = renderHook(() => useCallChatFocus('conv-1', 'root-1'));
    act(() => focusCallChatCard('conv-1', 'm-2'));
    expect(chat.result.current).toBe('m-2');
    expect(thread.result.current).toBeNull();
  });

  it('review round 9: another chat\'s card is not this chat\'s (a second call within the wait)', () => {
    const other = renderHook(() => useCallChatFocus('conv-2'));
    const same = renderHook(() => useCallChatFocus('conv-1'));
    act(() => focusCallChatCard('conv-1', 'm-3'));
    expect(other.result.current).toBeNull();
    expect(same.result.current).toBe('m-3');
  });
});
