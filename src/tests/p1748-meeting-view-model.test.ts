/**
 * @file p1748-meeting-view-model.test.ts
 * @description P1748: a meeting chat (kind 'circle') at the view-model sites: its name comes from the server,
 * it lives in the Inbox (not Channels), always shows, and previews carry the author's first name.
 */
import { describe, it, expect } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-mappers';
import { chatTitle, sourceLabel, previewLine, isChannel, isChatVisibleInList, matchesTab } from '@/app/pages/chat/chat-view-model';
import { conversationCopy } from '@/app/pages/chat/conversation-derived';
import { chatName } from '@/app/components/calls/call-ui-kit';
import { chatOffersListeningGame } from '@/app/data/call-listening-chat';

const circle = (title: string | null, extra: Partial<ChatSummary> = {}): ChatSummary =>
  ({
    conversationId: 'c1', kind: 'circle', title, other: null, org: null, event: null, ownerFirstName: null,
    lastMessage: null, unreadCount: 0, manualUnread: false, archived: false, lastReadAt: null, isPartner: false,
    membersSince: null, canSend: true, blockedByMe: false, ...extra,
  }) as ChatSummary;

describe('P1748 meeting chat view model', () => {
  it('names the chat from the server title, else "Meeting"', () => {
    expect(chatTitle(circle('Ada, Grace'))).toBe('Ada, Grace');
    expect(chatTitle(circle(null))).toBe('Meeting');
    expect(chatTitle(circle('   '))).toBe('Meeting');
    expect(chatName(circle('Ada, Grace'))).toBe('Ada, Grace');
    expect(chatName(circle(null))).toBe('Meeting');
    expect(chatName(circle('   ')), 'blank title falls back like chatTitle').toBe('Meeting');
  });

  it('sourceLabel says "a meeting" with no title, the title otherwise', () => {
    expect(sourceLabel('circle', null)).toBe('a meeting');
    expect(sourceLabel('circle', 'Ada, Grace')).toBe('Ada, Grace');
  });

  it('previews show the author first name, and You: for the viewer', () => {
    const last = (authorId: string) => ({ id: 'm', authorId, authorName: 'Grace Hopper', body: 'hi', kind: 'message' as const, isDeleted: false, createdAt: '2026-01-01T00:00:00Z' });
    expect(previewLine(circle(null, { lastMessage: last('p-g') }), 'me')).toEqual({ prefix: 'Grace: ', text: 'hi' });
    expect(previewLine(circle(null, { lastMessage: last('me') }), 'me')).toEqual({ prefix: 'You: ', text: 'hi' });
    // P1748 /finish round 13: a stored name with a leading space still gives the first name.
    expect(previewLine(circle(null, { lastMessage: { ...last('p-g'), authorName: '  Grace Hopper' } }), 'me')).toEqual({ prefix: 'Grace: ', text: 'hi' });
  });

  it('lives in the Inbox, not Channels, and always shows', () => {
    const c = circle(null);
    expect(isChannel(c)).toBe(false);
    expect(isChatVisibleInList(c)).toBe(true);
    expect(matchesTab(c, 'inbox')).toBe(true);
    expect(matchesTab(c, 'channels')).toBe(false);
  });

  it('composer placeholder uses the title', () => {
    expect(conversationCopy(circle('Ada, Grace')).placeholder).toBe('Message Ada, Grace');
    expect(conversationCopy(circle(null)).placeholder).toBe('Message Meeting');
  });

  it('offers the listening game', () => {
    expect(chatOffersListeningGame('circle')).toBe(true);
  });
});
