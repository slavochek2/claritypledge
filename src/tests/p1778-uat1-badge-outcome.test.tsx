// @vitest-environment jsdom
/**
 * P1778 UAT 1: the badge outcome at 10/10 is visible to the two players. Why no badge (the server's reason code,
 * worded for the Speaker and for the Listener), the earned headline as an in-app link to the Listener's badge page,
 * and the Listener's one control that opens the understanding point so agreeing earns on the spot. The browser
 * never decides the badge: after a save or a server signal it only reads again.
 */
import { quietSliderSaver } from '@/tests/helpers/quiet-slider-saver';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), getPoint: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: mocks.rpc, functions: { invoke: vi.fn() } } }));
vi.mock('@/app/data/points-service', () => ({ pointsService: { getPoint: mocks.getPoint } }));
vi.mock('@/app/pages/chat/call/ListeningRoundPointCard', () => ({
  ListeningRoundPointCard: ({ pointId, ownerId, onPositionSaved }: { pointId: string; ownerId: string | null; onPositionSaved?: () => void }) => (
    <div data-testid="stub-point-card" data-point-id={pointId} data-owner-id={String(ownerId)}>
      <button type="button" onClick={onPositionSaved}>save position</button>
    </div>
  ),
}));

import { getRoundBadge } from '@/app/data/call-listening-game';
import { PostRevealLiveSliders } from '@/app/pages/chat/call/ListeningRoundSections';
import { FreeModeSuccess } from '@/app/components/partners/free-mode-success';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const SPEAKER = 'user-id-1';
const LISTENER = 'user-id-2';

function badgeReply(over: Record<string, unknown> = {}) {
  mocks.rpc.mockResolvedValue({ data: { earned: false, count: 2, reason: null, point_id: null, ...over }, error: null });
}

function makeRound(overrides: Partial<ListeningRound> = {}): ListeningRound {
  return {
    id: 'r1', callId: 'c1', conversationId: 'conv1', eventId: 'ev1', threadRootId: 'root1', pointId: 'pt-topic', storyId: null,
    starterId: SPEAKER, partnerId: LISTENER, speakerId: SPEAKER, listenerId: LISTENER, speakerCard: 'speaker',
    listenerCard: 'listener', status: 'active', currentCheckIndex: 1, speakerSlider: 10, listenerSlider: 10,
    verified10At: '2026-12-02T10:03:00Z', badgeAgreedAt: null, lastRingBy: null, lastRingAt: null, stateVersion: 1, ringSeq: 0,
    endedBy: null, endReason: null, createdAt: '2026-12-02T10:00:00Z', acceptedAt: '2026-12-02T10:00:05Z', endedAt: null,
    ...overrides,
  };
}

function makeCheck(): ListeningCheck {
  return {
    id: 'chk1', roundId: 'r1', conversationId: 'conv1', checkIndex: 1, askedBy: SPEAKER, speakerId: SPEAKER,
    listenerId: LISTENER, speakerAnswered: true, listenerAnswered: true, speakerRating: 8, listenerRating: 4,
    verifiedUnderstanding: 4, ratingGap: 4, revealedAt: '2026-12-02T10:01:00Z', createdAt: '2026-12-02T10:00:00Z',
  };
}

function view(round: ListeningRound, viewerId = SPEAKER) {
  return (
    <MemoryRouter>
      <PostRevealLiveSliders
        round={round}
        check1={makeCheck()}
        viewerId={viewerId}
        nameOf={(id) => (id === SPEAKER ? 'Elif Yilmaz' : 'tessa lang')}
        slider={quietSliderSaver()}
        ending={false}
      />
    </MemoryRouter>
  );
}

describe('getRoundBadge parsing', () => {
  it.each(['no_position', 'disagrees', 'already_earned', 'none'] as const)('keeps the known reason %s', async (reason) => {
    badgeReply({ reason });
    expect(await getRoundBadge('r1')).toEqual({ earned: false, count: 2, reason, pointId: null });
  });

  it('an unknown reason code becomes null: the client shows nothing for a code it does not know', async () => {
    badgeReply({ reason: 'brand_new_code' });
    expect((await getRoundBadge('r1'))?.reason).toBeNull();
  });

  it('a missing reason (a server that predates it) is null; the point id comes through as pointId', async () => {
    mocks.rpc.mockResolvedValue({ data: { earned: false, count: 0 }, error: null });
    expect(await getRoundBadge('r1')).toEqual({ earned: false, count: 0, reason: null, pointId: null });
    badgeReply({ reason: 'disagrees', point_id: 'pt-understanding' });
    expect(await getRoundBadge('r1')).toEqual({ earned: false, count: 2, reason: 'disagrees', pointId: 'pt-understanding' });
  });

  it('a failed read is still null', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    expect(await getRoundBadge('r1')).toBeNull();
    errors.mockRestore();
  });
});

describe('the reason line', () => {
  it.each([
    ['no_position', "No badge point: Tessa hasn't agreed with this point yet"],
    ['disagrees', "No badge point: Tessa doesn't agree with this point"],
    ['already_earned', 'Tessa already has this badge point'],
  ] as const)('Speaker, %s', async (reason, line) => {
    badgeReply({ reason });
    render(view(makeRound(), SPEAKER));
    expect(await screen.findByTestId('listening-badge-reason')).toHaveTextContent(line);
    expect(screen.getByTestId('listening-badge-reason').textContent).toBe(line);
  });

  it.each([
    ['no_position', "No badge point: you haven't agreed with this point yet"],
    ['disagrees', "No badge point: you don't agree with this point"],
    ['already_earned', 'You already have this badge point'],
  ] as const)('Listener, %s', async (reason, line) => {
    badgeReply({ reason });
    render(view(makeRound(), LISTENER));
    await waitFor(() => expect(screen.getByTestId('listening-badge-reason').textContent).toBe(line));
  });

  it.each([['none'], [null], ['brand_new_code']])('reason %s: no line on either screen', async (reason) => {
    badgeReply({ reason });
    const speaker = render(view(makeRound(), SPEAKER));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(screen.queryByTestId('listening-badge-reason')).toBeNull();
    speaker.unmount();
    render(view(makeRound(), LISTENER));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(screen.queryByTestId('listening-badge-reason')).toBeNull();
  });

  it('earned: no reason line, even if a reason code came with it', async () => {
    badgeReply({ earned: true, count: 3, reason: 'none' });
    render(view(makeRound(), SPEAKER));
    await screen.findByText('Badge point earned! 3/9 clarity points verified');
    expect(screen.queryByTestId('listening-badge-reason')).toBeNull();
  });
});

describe('the earned headline is a link to the Listener\'s badge page', () => {
  it('Badge point earned!: an in-app link to /p/<listener id>/badge, no new tab', async () => {
    badgeReply({ earned: true, count: 3, reason: 'none' });
    render(view(makeRound(), SPEAKER));
    const link = await screen.findByRole('link', { name: 'Badge point earned! 3/9 clarity points verified' });
    expect(link).toHaveAttribute('href', `/p/${LISTENER}/badge`);
    expect(link).not.toHaveAttribute('target');
  });

  it('Full badge earned! at nine links the same way, on the Listener\'s screen too', async () => {
    badgeReply({ earned: true, count: 9, reason: 'none' });
    render(view(makeRound(), LISTENER));
    const link = await screen.findByRole('link', { name: 'Full badge earned! 9/9 clarity points verified' });
    expect(link).toHaveAttribute('href', `/p/${LISTENER}/badge`);
  });

  it('FreeModeSuccess without badgeHref (the /live page) keeps the headline plain text', () => {
    render(
      <FreeModeSuccess
        partnerName="Tessa"
        isChecker
        rounds={[]}
        finalListenerConfidence={10}
        finalSpeakerBelief={10}
        badgePointEarned
        badgeCount={2}
      />,
    );
    expect(screen.getByText('Badge point earned! 2/9 clarity points verified')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('agree on the spot (the Listener\'s control)', () => {
  it('shows for the Listener with no_position or disagrees and a point id; opens that one point with no owner row', async () => {
    mocks.getPoint.mockResolvedValue({ id: 'pt-understanding', statement: 'We should talk before we decide' });
    badgeReply({ reason: 'no_position', point_id: 'pt-understanding' });
    render(view(makeRound(), LISTENER));
    const open = await screen.findByTestId('listening-badge-agree-open');
    expect(open.className).toContain('min-h-10');
    await waitFor(() => expect(open).toHaveTextContent('We should talk before we decide'));
    expect(screen.queryByTestId('stub-point-card')).toBeNull();
    fireEvent.click(open);
    const card = screen.getByTestId('stub-point-card');
    expect(card).toHaveAttribute('data-point-id', 'pt-understanding');
    expect(card).toHaveAttribute('data-owner-id', 'null');
  });

  it('shows for disagrees too', async () => {
    mocks.getPoint.mockResolvedValue({ id: 'pt-understanding', statement: 'We should talk before we decide' });
    badgeReply({ reason: 'disagrees', point_id: 'pt-understanding' });
    render(view(makeRound(), LISTENER));
    expect(await screen.findByTestId('listening-badge-agree-open')).toBeInTheDocument();
  });

  it('while the point is read, a placeholder; a point this Listener cannot read gives no control, and the line stays', async () => {
    let resolve: (v: null) => void = () => undefined;
    mocks.getPoint.mockReturnValue(new Promise<null>((r) => { resolve = r; }));
    badgeReply({ reason: 'no_position', point_id: 'pt-understanding' });
    render(view(makeRound(), LISTENER));
    expect(await screen.findByTestId('listening-badge-agree-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('listening-badge-agree-open')).toBeNull();
    resolve(null);
    await waitFor(() => expect(screen.queryByTestId('listening-badge-agree-loading')).toBeNull());
    expect(screen.queryByTestId('listening-badge-agree-open')).toBeNull();
    expect(screen.getByTestId('listening-badge-reason')).toHaveTextContent("No badge point: you haven't agreed with this point yet");
  });

  it('never for the Speaker, even with the same reason and a point id', async () => {
    badgeReply({ reason: 'no_position', point_id: 'pt-understanding' });
    render(view(makeRound(), SPEAKER));
    await screen.findByTestId('listening-badge-reason');
    expect(screen.queryByTestId('listening-badge-agree-open')).toBeNull();
  });

  it('never for already_earned, and not without a point id', async () => {
    badgeReply({ reason: 'already_earned', point_id: 'pt-understanding' });
    const first = render(view(makeRound(), LISTENER));
    await screen.findByTestId('listening-badge-reason');
    expect(screen.queryByTestId('listening-badge-agree-open')).toBeNull();
    first.unmount();
    badgeReply({ reason: 'no_position', point_id: null });
    render(view(makeRound(), LISTENER));
    await screen.findByTestId('listening-badge-reason');
    expect(screen.queryByTestId('listening-badge-agree-open')).toBeNull();
  });

  it('a saved position reads the badge again; the earned headline then replaces the line', async () => {
    mocks.getPoint.mockResolvedValue({ id: 'pt-understanding', statement: 'We should talk before we decide' });
    badgeReply({ reason: 'no_position', point_id: 'pt-understanding' });
    render(view(makeRound(), LISTENER));
    fireEvent.click(await screen.findByTestId('listening-badge-agree-open'));
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    badgeReply({ earned: true, count: 1, reason: 'none' });
    fireEvent.click(screen.getByText('save position'));
    expect(await screen.findByText('Badge point earned! 1/9 clarity points verified')).toBeInTheDocument();
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('listening-badge-reason')).toBeNull();
    expect(screen.queryByTestId('listening-badge-agree-open')).toBeNull();
  });
});

describe('the server signal', () => {
  it('a change of badgeAgreedAt reads the badge again (the Speaker\'s screen learns of the agreement)', async () => {
    badgeReply({ reason: 'no_position' });
    const { rerender } = render(view(makeRound(), SPEAKER));
    await screen.findByTestId('listening-badge-reason');
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    badgeReply({ earned: true, count: 4, reason: 'none' });
    rerender(view(makeRound({ badgeAgreedAt: '2026-12-02T10:05:00Z' }), SPEAKER));
    expect(await screen.findByText('Badge point earned! 4/9 clarity points verified')).toBeInTheDocument();
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it('an unchanged badgeAgreedAt does not read again', async () => {
    badgeReply({ reason: 'no_position' });
    const { rerender } = render(view(makeRound({ badgeAgreedAt: 'same' }), SPEAKER));
    await screen.findByTestId('listening-badge-reason');
    rerender(view(makeRound({ badgeAgreedAt: 'same', stateVersion: 2 }), SPEAKER));
    await Promise.resolve();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});
