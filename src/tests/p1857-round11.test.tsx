/**
 * P1857 round 11. D122: your own small picture on a phone has no name over it, its bars only when weak, and room for a wide
 * camera. D123: a story shows none of its text in any step until it is opened. D125: the Members box links to profiles. D126:
 * the slider's ends stand under it. D121 is in p1857-round8-marks-and-notice, D124 in p1767-listening-polish, D127 (a real
 * layout) in e2e/p1857-call-layout.
 */
import { quietSliderSaver } from '@/tests/helpers/quiet-slider-saver';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ authors: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: { user: { id: 'p-me' } } }) }));
vi.mock('@/app/data/chat-ui-helpers', async (orig) => ({ ...(await orig<object>()), getChatAuthors: h.authors }));
vi.mock('@/app/data/group-service', () => ({ getGroupCreator: async () => 'p-me', removeFromGroup: vi.fn() }));
vi.mock('@/app/data/meeting-people-service', () => ({ getMeetingMemberIds: async () => ['p-me', 'p-ben'] }));
vi.mock('@/app/pages/chat/meeting/use-meeting-info', () => ({ useMeetingInfo: () => ({ info: { isHost: true, cap: 100000 } }), meetingInfoChanged: vi.fn() }));
vi.mock('@/app/pages/chat/call/ListeningRoundPointCard', () => ({ ListeningRoundPointCard: () => <div data-testid="point-card" /> }));
vi.mock('@/app/pages/chat/call/ListeningRoundStoryCard', () => ({ ListeningRoundStoryCard: () => <div data-testid="story-card" /> }));

import { CallStage } from '@/app/components/calls/CallStage';
import { CallTileView } from '@/app/components/calls/call-tile';
import { fittedBox } from '@/app/components/calls/picture-fit';
import type { CallTile } from '@/lib/calls/use-call';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-game';
import { ActivePreRevealSection, PendingView, PostRevealLiveSliders } from '@/app/pages/chat/call/ListeningRoundSections';
import { RoundTopic } from '@/app/pages/chat/call/RoundTopic';
import { keepTopicsOpenFor } from '@/app/pages/chat/call/use-topic-open';
import { MembersDialog } from '@/app/pages/chat/group/MembersDialog';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import { fakeCall } from './helpers/p1711-call-fakes';

const video = { attach: vi.fn(), detach: vi.fn() } as unknown as CallTile['video'];
const tile = (over: Partial<CallTile> = {}): CallTile => ({ identity: 'u1', name: 'Ada Lovelace', isLocal: true, isSpeaking: false, micMuted: false, video, quality: 'good', ...over });
let call = 0;
beforeEach(() => { call += 1; keepTopicsOpenFor(`round11-${call}:`); });
afterEach(cleanup);

describe('D122: your own small picture on a phone', () => {
  const own = (over: Partial<CallTile> = {}, ownOnPhone = true) => render(<CallTileView tile={tile(over)} speakingLabel="Speaking" mutedLabel="Muted" small fit="corner" ownOnPhone={ownOnPhone} />);

  it('no name; bars only while weak; muted and speaking are still said', () => {
    own();
    expect(screen.queryByTestId('call-tile-name')).toBeNull();
    expect(screen.queryByTestId('connection-bars')).toBeNull();
    cleanup();
    for (const quality of ['poor', 'lost'] as const) {
      own({ quality });
      expect(screen.getByTestId('connection-bars').dataset.quality).toBe(quality);
      cleanup();
    }
    own({ micMuted: true, isSpeaking: true });
    expect(screen.getByRole('img', { name: 'Muted' })).toBeInTheDocument();
    expect(screen.getByTestId('call-tile-speaking')).toHaveTextContent('Speaking');
  });

  it('a desktop\'s keeps the name and the bars', () => {
    own({}, false);
    expect(screen.getByTestId('call-tile-name')).toHaveTextContent('Ada');
    expect(screen.getByTestId('connection-bars')).toBeInTheDocument();
  });

  it('a call of two: the phone\'s stage draws it so, the desktop\'s does not', () => {
    const stage = (isDesktop: boolean) => render(
      <CallStage isDesktopOverride={isDesktop} preview={null} onOk={vi.fn()} listening={{ enabled: true, rosterLoaded: true, optedInIds: new Set(), openRound: null } as never}
        model={{ mode: 'direct', conversationId: 'c', name: 'Ben', status: '00:10', direct: true, message: null, chat: undefined } as never}
        call={fakeCall({ status: 'in-call', tiles: [tile(), tile({ identity: 'u2', name: 'Ben', isLocal: false })] })} />,
    );
    stage(false);
    expect(within(screen.getByTestId('call-self-view')).queryByTestId('call-tile-name')).toBeNull();
    expect(screen.getAllByTestId('call-tile-name').map((n) => n.textContent)).toEqual(['Ben']);
    cleanup();
    stage(true);
    expect(within(screen.getByTestId('call-self-view')).getByTestId('call-tile-name')).toHaveTextContent('Ada');
  });

  it('its room gives a wide camera 144 x 81 px (was 81 x 46) and an upright one 81 x 144, as before', () => {
    const room = { width: 144, height: 144 };
    expect(fittedBox(room, 16 / 9)).toEqual({ width: 144, height: 81 });
    expect(fittedBox(room, 9 / 16)).toEqual({ width: 81, height: 144 });
  });
});

const round = (over: Partial<ListeningRound> = {}) => ({
  id: 'r1', status: 'active', starterId: 'u2', partnerId: 'u1', speakerId: 'u2', listenerId: 'u1', pointId: null, storyId: 's1', endedBy: null, threadRootId: 'root-1',
  speakerSlider: 6, listenerSlider: 7, verified10At: null, badgeAgreedAt: null, createdAt: '2026-01-01T10:00:00Z', ...over,
}) as unknown as ListeningRound;
const check = (over: Partial<ListeningCheck> = {}) => ({ id: 'c1', roundId: 'r1', checkIndex: 1, speakerId: 'u2', listenerId: 'u1', speakerAnswered: true, listenerAnswered: true, speakerRating: 6, listenerRating: 7, revealedAt: '2026-01-01T10:01:00Z', ...over }) as unknown as ListeningCheck;
const nameOf = (id: string) => (id === 'u1' ? 'Ada' : 'Ben');
const WORDS = 'The meeting that went nowhere';
const topicFor = (r: ListeningRound, kind: 'story' | 'point', inCard = false) => <RoundTopic inCard={inCard} round={r} viewerId="u1" topicPreview={{ kind, id: 'x', text: WORDS } as never} />;

describe('D123: a story shows none of its text until it is opened, in every step', () => {
  const steps = (kind: 'story' | 'point') => {
    const about = kind === 'story' ? {} : { storyId: null, pointId: 'p1' };
    const r = (over: Partial<ListeningRound> = {}) => round({ ...about, ...over });
    return {
      'you asked, waiting': <PendingView round={r({ status: 'pending', speakerId: 'u1', partnerId: 'u2' })} viewerId="u1" busy={null} nameOf={nameOf} onCancel={vi.fn()} onNotNow={vi.fn()} topic={topicFor(r(), kind)} />,
      'your number': <ActivePreRevealSection round={r()} check1={check({ listenerAnswered: false })} viewerId="u1" busy={null} nameOf={nameOf} onSubmitRating={vi.fn()} topic={topicFor(r(), kind)} cardTopic={topicFor(r(), kind, true)} />,
      'you answered': <ActivePreRevealSection round={r()} check1={check({ speakerAnswered: false })} viewerId="u1" busy={null} nameOf={nameOf} onSubmitRating={vi.fn()} topic={topicFor(r(), kind)} />,
      'both answered': <PostRevealLiveSliders round={r()} check1={check()} viewerId="u1" nameOf={nameOf} slider={quietSliderSaver()} topic={topicFor(r(), kind)} />,
      ended: <PostRevealLiveSliders round={r({ status: 'ended' })} check1={check()} viewerId="u1" nameOf={nameOf} slider={quietSliderSaver()} topic={topicFor(r(), kind)} />,
    };
  };

  it.each(Object.keys(steps('story')))('%s: "See the story" alone; it opens and says "Show less"', (step) => {
    const v = render(<MemoryRouter>{steps('story')[step as keyof ReturnType<typeof steps>]}</MemoryRouter>);
    const line = screen.getByTestId('listening-topic-line');
    expect(line.textContent).toBe('See the story');
    expect(v.container.textContent).not.toContain(WORDS);
    expect(screen.queryByTestId('story-card')).toBeNull();
    fireEvent.click(line);
    expect(line.textContent).toBe('Show less');
    expect(screen.getByTestId('story-card')).toBeInTheDocument();
  });

  it.each(Object.keys(steps('point')))('%s: a point keeps its text and "Show all"', (step) => {
    render(<MemoryRouter>{steps('point')[step as keyof ReturnType<typeof steps>]}</MemoryRouter>);
    expect(screen.getByTestId('listening-topic-line')).toHaveTextContent(WORDS);
    expect(screen.getByTestId('topic-open-mark')).toHaveTextContent('Show all');
  });
});

describe('D125: the Members box', () => {
  const person = (id: string, name: string, slug: string | null) => ({ id, name, slug, avatarUrl: null, avatarColor: null, hasPledged: false });

  it('the picture and the name are one link to the profile; no page, no link; no cap in the title', async () => {
    h.authors.mockResolvedValue([person('p-me', 'Me Myself', 'me-myself'), person('p-ben', 'Ben Test', null)]);
    const onClose = vi.fn();
    render(<MemoryRouter><MembersDialog conversationId="g1" onClose={onClose} /></MemoryRouter>);
    expect(await screen.findByText('Members · 2')).toBeInTheDocument();
    const [mine, ben] = screen.getAllByTestId('group-member');
    const link = within(mine!).getByRole('link', { name: /Me Myself/ });
    expect(link).toHaveAttribute('href', '/p/me-myself');
    expect(link.children.length, 'picture and name').toBe(2);
    fireEvent.click(link, { metaKey: true });
    expect(onClose, 'another tab: the box stays').not.toHaveBeenCalled();
    fireEvent.click(link);
    expect(onClose, 'the box closes as you go').toHaveBeenCalledTimes(1);
    expect(within(ben!).queryByRole('link')).toBeNull();
    expect(ben).toHaveTextContent('Ben Test');
    await waitFor(() => expect(mine).toHaveTextContent('Creator'));
    expect(within(ben!).getByRole('button', { name: 'Remove Ben Test' })).toBeInTheDocument();
  });
});

describe('D126: the ends of the scale stand under the slider', () => {
  const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('while you give your number, with the hint in the same place, and once both have', () => {
    render(<MemoryRouter><ActivePreRevealSection round={round()} check1={check({ listenerAnswered: false })} viewerId="u1" busy={null} nameOf={nameOf} onSubmitRating={vi.fn()} topic={null} /></MemoryRouter>);
    const row = screen.getByTestId('rating-label-row');
    expect(row).toHaveTextContent('Not at allComplete cognitive understanding');
    expect(after(screen.getByRole('slider'), row)).toBe(true);
    expect(after(row, screen.getByRole('button', { name: 'Submit' }))).toBe(true);
    expect(row.className, 'the slider keeps its whole reach').toContain('pointer-events-none');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(within(row).getByTestId('rating-empty-hint')).toBeInTheDocument();
    cleanup();
    render(<PostRevealLiveSliders round={round()} check1={check()} viewerId="u1" nameOf={nameOf} slider={quietSliderSaver()} />);
    expect(after(screen.getByRole('slider'), screen.getByTestId('listening-slider-ends'))).toBe(true);
  });

  it('/live and the letters keep them over the scale', () => {
    render(<ComprehensionRatingCard question="How well?" onSelect={vi.fn()} scale="slider" />);
    expect(after(screen.getByTestId('rating-label-row'), screen.getByRole('slider'))).toBe(true);
  });
});
