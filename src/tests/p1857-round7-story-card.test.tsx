/**
 * P1857 round 7 review (D98): "Open meeting chat" after a story opens Meeting chat on the story's own card, not on the chat's newest
 * message (someone may have written since). Review r6: the card is read from the server with the thread's drafts (get_clarify_thread's
 * story_cards, and each card's thread), so the press reads nothing, waits for nothing, and names the card the server actually posted:
 * not a guess from the point's cards, and not a search of the messages Meeting chat holds.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import { mapDraft } from '@/app/data/clarify-draft-map';

const openMeetingChat = vi.fn();
const game = { meetingChatId: 'meet', openMeetingChat };
vi.mock('@/app/pages/chat/call/ListeningGameContext', async () => ({
  ...(await vi.importActual<object>('@/app/pages/chat/call/ListeningGameContext')), useListeningGameContext: () => game,
}));

import { useOpenMeetingChat } from '@/app/pages/chat/use-open-meeting-chat';

const pointDraft = { id: 'd1', kind: 'point', point: { id: 'p1' }, published: [{ conversationId: 'meet', messageId: 'm-point', threadRootId: null }] };
const story = (id: string, messageId: string, threadRootId: string | null = null) => ({
  id, kind: 'story', published: [], storyPublished: true, publishedStoryId: `s-${id}`, linkPointId: 'p1', storyCards: [{ conversationId: 'meet', messageId, threadRootId }],
});
const list = (...d: object[]) => d as unknown as ClarifyDraft[];

describe('P1857 round 7 review, D98: the press', () => {
  beforeEach(() => openMeetingChat.mockReset());

  it('a story newest: Meeting chat on that story\'s own card', () => {
    const { result } = renderHook(() => useOpenMeetingChat(list(pointDraft, story('d2', 'm-s1'), story('d3', 'm-s2'))));
    result.current!();
    expect(openMeetingChat).toHaveBeenCalledWith('m-s2', null);
  });

  it('a card in a thread of Meeting chat: that thread', () => {
    const { result } = renderHook(() => useOpenMeetingChat(list(pointDraft, story('d2', 'm-s1', 'root-1'))));
    result.current!();
    expect(openMeetingChat).toHaveBeenCalledWith('m-s1', 'root-1');
  });

  it('a point newest: its card', () => {
    const { result } = renderHook(() => useOpenMeetingChat(list(story('d0', 'm-s0'), pointDraft)));
    result.current!();
    expect(openMeetingChat).toHaveBeenCalledWith('m-point', null);
  });

  it('nothing of the thread in Meeting chat, or no call: no button', () => {
    expect(renderHook(() => useOpenMeetingChat(list({ ...pointDraft, published: [] }))).result.current).toBeUndefined();
    game.meetingChatId = undefined as unknown as string;
    expect(renderHook(() => useOpenMeetingChat(list(pointDraft))).result.current).toBeUndefined();
    game.meetingChatId = 'meet';
  });
});

describe('P1857 round 7 review r6, D98: get_clarify_thread\'s cards come through', () => {
  const base = { id: 'd', state: 'done', created_at: '2026-01-01T00:00:00Z' };
  it('a story\'s own cards, each with its thread', () => {
    const d = mapDraft({ ...base, kind: 'story', story_published: true, published_story_id: 's1',
      story_cards: [{ conversation_id: 'meet', message_id: 'm1', thread_root_id: 'root-1' }, { conversation_id: 'meet', message_id: 'm2', thread_root_id: null }, { message_id: 'bad' }] });
    expect(d?.storyCards).toEqual([{ conversationId: 'meet', messageId: 'm1', threadRootId: 'root-1' }, { conversationId: 'meet', messageId: 'm2', threadRootId: null }]);
  });
  it('a point\'s cards carry their thread; an answer without story_cards gives none', () => {
    const d = mapDraft({ ...base, kind: 'point', published: [{ conversation_id: 'meet', message_id: 'm1', thread_root_id: 'root-1' }] });
    expect(d?.published).toEqual([{ conversationId: 'meet', messageId: 'm1', threadRootId: 'root-1' }]);
    expect(d?.storyCards).toEqual([]);
  });
});
