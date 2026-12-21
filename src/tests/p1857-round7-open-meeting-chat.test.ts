/**
 * P1857 round 7, D98 (founder, after "Published. That is everything I found." with only "Another point": "open chat?"): in a call, after a
 * publish, "Open meeting chat" opens Meeting chat on the newest card this thread put there: a point's card by its message, a story's at the
 * chat's newest message (its message is not known here); nothing of this thread in Meeting chat, no button.
 */
import { describe, expect, it } from 'vitest';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import { meetingChatCard } from '@/app/pages/chat/clarify-story-lines';

const point = (id: string, published: { conversationId: string; messageId: string }[]): ClarifyDraft => ({ id, kind: 'point', published } as unknown as ClarifyDraft);
const story = (id: string, storyPublished: boolean): ClarifyDraft => ({ id, kind: 'story', published: [], storyPublished } as unknown as ClarifyDraft);

describe('P1857 round 7, D98: the card "Open meeting chat" opens on', () => {
  it('a published point: its card in Meeting chat', () => {
    expect(meetingChatCard([point('d1', [{ conversationId: 'meet', messageId: 'm1' }])], 'meet')).toBe('m1');
  });

  it('a story published after the point: the chat\'s newest message', () => {
    expect(meetingChatCard([point('d1', [{ conversationId: 'meet', messageId: 'm1' }]), story('d2', true)], 'meet')).toBeNull();
  });

  it('a story not yet published is passed over for the point before it', () => {
    expect(meetingChatCard([point('d1', [{ conversationId: 'meet', messageId: 'm1' }]), story('d2', false)], 'meet')).toBe('m1');
  });

  it('a card in another chat, nothing published, or no call: no button', () => {
    expect(meetingChatCard([point('d1', [{ conversationId: 'other', messageId: 'm9' }])], 'meet')).toBeUndefined();
    expect(meetingChatCard([point('d1', [])], 'meet')).toBeUndefined();
    expect(meetingChatCard([point('d1', [{ conversationId: 'meet', messageId: 'm1' }])], undefined)).toBeUndefined();
  });
});
