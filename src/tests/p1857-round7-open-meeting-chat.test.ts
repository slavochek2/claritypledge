/**
 * P1857 round 7, D98 (founder, after "Published. That is everything I found." with only "Another point": "open chat?"): in a call, after a
 * publish, "Open meeting chat" opens Meeting chat on the newest card this thread put there, a point's or a story's (round 7 review: others
 * may have written after it, so it is not the chat's newest message), in the thread it went into; nothing of this thread in Meeting chat,
 * no button. Review r6: a story's card is read from the server with the drafts (where it goes, and whether it is posted at all, is the
 * server's choice), so it is never worked out from its point's cards.
 */
import { describe, expect, it } from 'vitest';
import type { ChatCard, ClarifyDraft } from '@/app/data/clarify-service';
import { meetingChatCard } from '@/app/pages/chat/clarify-story-lines';

const card = (conversationId: string, messageId: string, threadRootId: string | null = null): ChatCard => ({ conversationId, messageId, threadRootId });
const point = (id: string, published: ChatCard[]): ClarifyDraft => ({ id, kind: 'point', point: { id: `p-${id}` }, published } as unknown as ClarifyDraft);
const story = (id: string, storyCards: ChatCard[] | undefined): ClarifyDraft => ({ id, kind: 'story', published: [], storyPublished: true, publishedStoryId: 's1', linkPointId: 'p-d1', storyCards } as unknown as ClarifyDraft);

describe('P1857 round 7, D98: the card "Open meeting chat" opens on', () => {
  it('a published point: its card in Meeting chat', () => {
    expect(meetingChatCard([point('d1', [card('meet', 'm1')])], 'meet')).toEqual({ messageId: 'm1', threadRootId: null });
  });

  it('a story published after the point: the story\'s own card, not the point\'s', () => {
    expect(meetingChatCard([point('d1', [card('meet', 'm1')]), story('d2', [card('meet', 'm-story')])], 'meet')).toEqual({ messageId: 'm-story', threadRootId: null });
  });

  it('a card that went into a thread of Meeting chat: with that thread', () => {
    expect(meetingChatCard([point('d1', [card('meet', 'm1', 'root-1')]), story('d2', [card('meet', 'm-story', 'root-1')])], 'meet'))
      .toEqual({ messageId: 'm-story', threadRootId: 'root-1' });
  });

  it('a story whose card is in another chat, or has none (a refused post, deleted, not published): passed over for the card before it', () => {
    expect(meetingChatCard([point('d1', [card('meet', 'm1')]), story('d2', [card('other', 'm9')])], 'meet')).toEqual({ messageId: 'm1', threadRootId: null });
    expect(meetingChatCard([point('d1', [card('meet', 'm1')]), story('d2', [])], 'meet')).toEqual({ messageId: 'm1', threadRootId: null });
    expect(meetingChatCard([point('d1', [card('meet', 'm1')]), story('d2', undefined)], 'meet')).toEqual({ messageId: 'm1', threadRootId: null });
  });

  it('a story\'s card in Meeting chat while its point\'s card is elsewhere: the story\'s card (the server put it there)', () => {
    expect(meetingChatCard([point('d1', [card('other', 'm9')]), story('d2', [card('meet', 'm-story')])], 'meet')).toEqual({ messageId: 'm-story', threadRootId: null });
  });

  it('a draft with cards in two chats: its newest in Meeting chat', () => {
    expect(meetingChatCard([point('d1', [card('meet', 'm1'), card('other', 'm9'), card('meet', 'm2')])], 'meet')).toEqual({ messageId: 'm2', threadRootId: null });
  });

  it('a card in another chat, nothing published, or no call: no button', () => {
    expect(meetingChatCard([point('d1', [card('other', 'm9')])], 'meet')).toBeUndefined();
    expect(meetingChatCard([point('d1', [])], 'meet')).toBeUndefined();
    expect(meetingChatCard([point('d1', [card('meet', 'm1')])], undefined)).toBeUndefined();
  });
});
