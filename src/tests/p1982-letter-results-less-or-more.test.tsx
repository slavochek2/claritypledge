/**
 * @file p1982-letter-results-less-or-more.test.tsx
 * @description P1982: under the two numbers, a private letter's results page says which way they differ. The whole
 * page is drawn from the numbers the server returns, so what sets the direction and what reads it are tested together.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual('react-router-dom')),
  useParams: () => ({ id: 'letter-1' }),
}));
vi.mock('@/auth', () => {
  const auth = { user: { id: 'user-1' }, session: null, sessionChecked: true, isLoading: false };
  return { useAuth: () => auth };
});
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
vi.mock('@/app/components/partners/live-story-card-expanded', () => ({ LiveStoryCardExpanded: () => <div /> }));
vi.mock('@/app/components/letters/letter-participant-row', () => ({ LetterParticipantRow: () => <div /> }));
vi.mock('@/app/components/layout/focus-header', () => ({ FocusHeader: () => <div /> }));
vi.mock('@/app/components/layout/bottom-back-button', () => ({ BottomBackButton: () => <div /> }));

const svc = vi.hoisted(() => ({
  getLetterResults: vi.fn(),
  getExplainBacksForDelivery: vi.fn().mockResolvedValue([]),
  getDeliveriesForLetter: vi.fn().mockResolvedValue([]),
  uploadExplainBack: vi.fn(),
  getProfileNames: vi.fn().mockResolvedValue({}),
  getLetterPositionStories: vi.fn().mockResolvedValue(new Map()),
  markDeliverySeenBySender: vi.fn().mockResolvedValue(undefined),
  markExplainBackRead: vi.fn(),
}));
vi.mock('@/app/data/letters-service', () => svc);
vi.mock('@/app/data/points-service', () => ({
  pointsService: { getMyPositionsForPoints: vi.fn().mockResolvedValue(new Map()), setPosition: vi.fn(), removePosition: vi.fn() },
}));

import { LetterResultsPage } from '@/app/pages/letter-results-page';

const results = (perspective: 'sender' | 'receiver', authorBelieves: number, readerSays: number) => ({
  perspective,
  mode: 'one-to-one',
  snapshots: [{
    letter_id: 'letter-1', story_id: 's1', version_id: 'v1', position: 0, visibility: 'published',
    point_config: { storyText: 'A story', storyTitle: 'A story', points: [] },
  }],
  pointResponses: [],
  predictions: [{ story_id: 's1', prediction: authorBelieves }],
  ratings: [{ story_id: 's1', listener_rating: readerSays }],
  senderProfile: { id: 'snd', name: 'Alice', hasPledged: false, earsCount: 0 },
  receiverProfile: { id: 'rcv', name: 'Bob', hasPledged: false, earsCount: 0 },
  senderName: 'Alice', receiverName: 'Bob',
});

const open = () => render(<MemoryRouter initialEntries={['/letter/letter-1/results?delivery=d1']}><LetterResultsPage /></MemoryRouter>);
const line = async () => (await screen.findByText(/as much|^less$|^more$/)).closest('p')!.textContent;

beforeEach(() => { svc.getLetterResults.mockReset(); });

describe('P1982: the results page says which way the two numbers differ', () => {
  it.each([
    [3, 8, 'less'],
    [8, 3, 'more'],
    [6, 6, 'exactly as much'],
  ])('the author believes %i, the reader says %i: "%s", for both of them', async (authorBelieves, readerSays, word) => {
    svc.getLetterResults.mockResolvedValue(results('sender', authorBelieves, readerSays));
    const author = open();
    expect(await line()).toMatch(new RegExp(`^You (think|believe) Bob understand ${word}( than|) ?(as )?they think$`));
    author.unmount();

    // A reader without an account and without a name
    svc.getLetterResults.mockResolvedValue({ ...results('sender', authorBelieves, readerSays), receiverProfile: null, receiverName: null });
    const unnamed = open();
    expect(await line()).toMatch(new RegExp(`^You (think|believe) they understand ${word}( than|) ?(as )?they think$`));
    unnamed.unmount();

    svc.getLetterResults.mockResolvedValue(results('receiver', authorBelieves, readerSays));
    open();
    expect(await line()).toMatch(new RegExp(`^Alice (thinks|believes) you understand ${word}( than|) ?(as )?you think$`));
  });

  it('says nothing about a direction while one of the numbers is missing', async () => {
    svc.getLetterResults.mockResolvedValue({ ...results('sender', 3, 8), ratings: [] });
    const unrated = open();
    expect(await screen.findByText('Your belief')).toBeInTheDocument();
    expect(screen.queryByText(/they think$/)).not.toBeInTheDocument();
    unrated.unmount();

    svc.getLetterResults.mockResolvedValue({ ...results('receiver', 3, 8), predictions: [] });
    open();
    expect(await screen.findByText('Your belief')).toBeInTheDocument();
    expect(screen.queryByText(/you think$/)).not.toBeInTheDocument();
  });
});
