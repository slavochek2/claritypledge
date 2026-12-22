/**
 * P1767, the founder's second live test: one question for both people, "belief" on both sides, the shared number, real
 * names, the point as one line on a phone, and a chat message that is hard to miss.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CallNoticeList } from '@/app/components/calls/room/CallNoticeList';
import { clearCallNotices, noticeMs } from '@/app/components/calls/room/call-notices';
import { useMessageNotice } from '@/app/components/calls/room/use-call-notice-sources';
import { RoundButton } from '@/app/components/calls/RoundButton';
import type { ChatSummary } from '@/app/data/chat-service';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { LISTENING_GAME_UI as UI, roundTopicKind } from '@/app/pages/chat/call/call-listening-copy';
import { RoundJourneyCard } from '@/app/pages/chat/call/RoundJourney';
import { RoundTopic } from '@/app/pages/chat/call/RoundTopic';
import { useRoundNames } from '@/app/pages/chat/call/use-round-names';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('@/app/pages/chat/call/ListeningRoundPointCard', () => ({ ListeningRoundPointCard: () => <div data-testid="point-card" /> }));
afterEach(cleanup);

describe('one question for both people', () => {
  it.each([
    [null, "your intended meaning?", "Slava's intended meaning?"],
    ['point', 'the experience or reasoning behind your position on this point?', "the experience or reasoning behind Slava's position on this point?"],
    ['story', 'your intended meaning behind your story?', "Slava's intended meaning behind their story?"],
  ] as const)('about %s', (topic, speaker, listener) => {
    expect(UI.speakerQuestion('Tessa Example', topic)).toBe(`How well do you believe Tessa understands ${speaker}`);
    expect(UI.listenerQuestion('Slava Example', topic)).toBe(`How well do you believe you understand ${listener}`);
  });
  it('the topic decides the wording', () => {
    expect([roundTopicKind('p', null), roundTopicKind(null, 's'), roundTopicKind(null, null)]).toEqual(['point', 'story', null]);
  });
});

const check = { speakerRating: 8, listenerRating: 4 } as ListeningCheck;

describe('the journey', () => {
  it.each([[9, 6, '6/10'], [3, 7, '3/10'], [5, 5, '5/10']])('belief %i and %i share %s', (a, b, text) => {
    render(<RoundJourneyCard viewer="speaker" speakerName="Slava" listenerName="Tessa" check1={check} liveBelief={a} liveConfidence={b} />);
    expect(screen.getByTestId('listening-shared-understanding').textContent).toBe(`Shared understanding${text}`);
  });
  // P1857 D9: one line for each person, named by the person, replaces the "Your belief" / "Slava's belief" labels.
  it('names each person on their own line and never says confidence', () => {
    const { container } = render(<RoundJourneyCard viewer="listener" speakerName="Slava" listenerName="Tessa" check1={check} liveBelief={5} liveConfidence={5} />);
    expect(screen.getAllByTestId('journey-row').map((r) => r.getAttribute('aria-label'))).toEqual([
      'Slava: started at 8, now 5 out of 10',
      'You: started at 4, now 5 out of 10',
    ]);
    expect(container.textContent).not.toMatch(/confidence/i);
  });
});

const round = { id: 'r1', speakerId: 'u1', partnerId: 'u2', listenerId: 'u2', pointId: 'p1', storyId: null } as ListeningRound;

it('asks for both names of the round, so nobody is called "Participant"', () => {
  const ensureAuthors = vi.fn();
  const Probe = () => { useRoundNames(round); return null; };
  render(<ChatContext.Provider value={{ ensureAuthors } as unknown as ChatContextValue}><Probe /></ChatContext.Provider>);
  expect(ensureAuthors).toHaveBeenCalledWith(['u1', 'u2']);
  // The person who asked can be the Listener: then the partner is the Speaker, and both are still read.
  const Swapped = () => { useRoundNames({ ...round, speakerId: 'u2', listenerId: 'u1', starterId: 'u1', partnerId: 'u2' }); return null; };
  render(<ChatContext.Provider value={{ ensureAuthors } as unknown as ChatContextValue}><Swapped /></ChatContext.Provider>);
  expect(ensureAuthors).toHaveBeenLastCalledWith(['u2', 'u1']);
});

it('the point is one line that opens and closes on a tap', () => {
  render(<RoundTopic round={round} viewerId="u1" topicPreview={{ kind: 'point', id: 'p1', text: 'Meetings need a goal' }} />);
  const line = screen.getByTestId('listening-topic-line');
  const body = screen.getByTestId('point-card').parentElement!;
  expect(line.textContent).toContain('Meetings need a goal');
  expect(line.getAttribute('aria-expanded')).toBe('false');
  expect(body.className).toContain('max-lg:hidden'); // P1857 D83: the call's phone layout runs to 1023 px
  fireEvent.click(line);
  expect(line.getAttribute('aria-expanded')).toBe('true');
  expect(body.className).not.toContain('hidden');
  fireEvent.click(line);
  expect(body.className).toContain('max-lg:hidden'); // P1857 D83: the call's phone layout runs to 1023 px
});

describe('a message while the chat is closed', () => {
  beforeEach(() => { vi.useFakeTimers(); clearCallNotices(); });
  afterEach(() => { vi.useRealTimers(); });
  const chat = (n: number, id: string, over: object = {}) => ({
    conversationId: 'c1', kind: 'event', unreadCount: n,
    lastMessage: { id, authorId: 'u2', authorName: 'Tessa Example', body: `text ${id}`, kind: 'text', isDeleted: false, createdAt: '2026-12-04T00:00:00Z' },
    ...over,
  }) as unknown as ChatSummary;
  // D113: the message notice is one of the call's notices at the top.
  const MessageSaid = ({ c, open, onOpen }: { c: ChatSummary; open: boolean; onOpen: () => void }) => {
    useMessageNotice(c, open);
    return <CallNoticeList onOpenChat={onOpen} />;
  };
  const tree = (c: ChatSummary, open = false, onOpen = vi.fn()) => (
    <ChatContext.Provider value={{ userId: 'u1' } as unknown as ChatContextValue}><MessageSaid c={c} open={open} onOpen={onOpen} /></ChatContext.Provider>
  );
  const notice = () => screen.queryByTestId('call-chat-notice');

  it('D113: shows who wrote what, opens the chat on a tap and goes by itself', () => {
    const onOpen = vi.fn();
    const v = render(tree(chat(0, 'a'), false, onOpen));
    expect(notice()).toBeNull();
    v.rerender(tree(chat(1, 'b'), false, onOpen));
    expect(notice()!.textContent).toBe('Tessa: text b');
    // Read out once, and the button says where it leads.
    expect(screen.getByRole('status').textContent).toBe('Tessa: text b');
    expect(screen.getByRole('button', { name: 'Chat: Tessa: text b' })).toBe(notice());
    expect(notice()!.closest('[role="status"]')).toBeNull();
    fireEvent.click(notice()!);
    expect(onOpen).toHaveBeenCalledOnce();
    // The press took it away; the next message goes by itself after its notice time.
    expect(notice()).toBeNull();
    v.rerender(tree(chat(2, 'c'), false, onOpen));
    act(() => { vi.advanceTimersByTime(noticeMs('Tessa: text c') - 100); });
    expect(notice()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(notice()).toBeNull();
  });
  it('a second message replaces the first and gets its own time', () => {
    const v = render(tree(chat(0, 'a')));
    v.rerender(tree(chat(1, 'b')));
    act(() => { vi.advanceTimersByTime(4000); });
    v.rerender(tree(chat(2, 'c')));
    act(() => { vi.advanceTimersByTime(4000); });
    expect(notice()!.textContent).toBe('Tessa: text c');
  });
  it('nothing for messages already unread on joining, with the chat open, after reading, for a deleted one, or on changing calls', () => {
    const v = render(tree(chat(3, 'a')));
    expect(notice()).toBeNull();
    v.rerender(tree(chat(4, 'b'), true));
    expect(notice()).toBeNull();
    v.rerender(tree(chat(5, 'c')));
    expect(notice()).not.toBeNull();
    v.rerender(tree(chat(0, 'c')));
    expect(notice()).toBeNull();
    v.rerender(tree(chat(1, 'd', { lastMessage: { ...chat(1, 'd').lastMessage, isDeleted: true } })));
    expect(notice()).toBeNull();
    v.rerender(tree(chat(9, 'e', { conversationId: 'c2' })));
    expect(notice()).toBeNull();
  });
});

it('the Chat button shows the number, not the dot', () => {
  const v = render(<RoundButton testId="b" label="Chat" dot count={120} dotLabel="120 new messages" icon={null} onClick={() => {}} />);
  expect(screen.getByTestId('round-button-count').textContent).toBe('99+');
  expect(screen.getByTestId('b').getAttribute('aria-label')).toBe('Chat (120 new messages)');
  v.rerender(<RoundButton testId="b" label="Chat" count={0} icon={null} onClick={() => {}} />);
  expect(screen.queryByTestId('round-button-count')).toBeNull();
});
