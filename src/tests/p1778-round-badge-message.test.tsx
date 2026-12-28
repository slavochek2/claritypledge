// @vitest-environment jsdom
/**
 * P1778: the 10/10 view in a call shows the badge message the server recorded for the round: shown when earned (with the
 * running count), absent when not earned or when the read failed (the 10/10 view stays), and not requested until the
 * server has verified the 10/10.
 */
import { quietSliderSaver } from '@/tests/helpers/quiet-slider-saver';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';

const badge = vi.hoisted(() => ({ getRoundBadge: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  getRoundBadge: badge.getRoundBadge,
}));

import { PostRevealLiveSliders } from '@/app/pages/chat/call/ListeningRoundSections';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function makeRound(overrides: Partial<ListeningRound> = {}): ListeningRound {
  return {
    id: 'r1', callId: 'c1', conversationId: 'conv1', eventId: 'ev1', threadRootId: 'root1', pointId: null, storyId: null,
    starterId: 'user-id-1', partnerId: 'user-id-2', speakerId: 'user-id-1', listenerId: 'user-id-2', speakerCard: 'speaker',
    listenerCard: 'listener', status: 'active', currentCheckIndex: 1, speakerSlider: 10, listenerSlider: 10,
    verified10At: '2026-12-02T10:03:00Z', badgeAgreedAt: null, lastRingBy: null, lastRingAt: null, stateVersion: 1, ringSeq: 0, endedBy: null,
    endReason: null, createdAt: '2026-12-02T10:00:00Z', acceptedAt: '2026-12-02T10:00:05Z', endedAt: null,
    ...overrides,
  };
}

function makeCheck(): ListeningCheck {
  return {
    id: 'chk1', roundId: 'r1', conversationId: 'conv1', checkIndex: 1, askedBy: 'user-id-1', speakerId: 'user-id-1',
    listenerId: 'user-id-2', speakerAnswered: true, listenerAnswered: true, speakerRating: 8, listenerRating: 4,
    verifiedUnderstanding: 4, ratingGap: 4, revealedAt: '2026-12-02T10:01:00Z', createdAt: '2026-12-02T10:00:00Z',
  };
}

function view(round: ListeningRound, viewerId = 'user-id-1') {
  // UAT 1: the earned headline is a router link, so the view needs a router.
  return (
    <MemoryRouter>
      <PostRevealLiveSliders
        round={round}
        check1={makeCheck()}
        viewerId={viewerId}
        nameOf={(id) => (id === 'user-id-1' ? 'Elif' : 'Tessa')}
        slider={quietSliderSaver()}
        ending={false}
      />
    </MemoryRouter>
  );
}

describe('P1778: badge message on the 10/10 view', () => {
  it('earned: the message shows with the running count', async () => {
    badge.getRoundBadge.mockResolvedValue({ earned: true, count: 3 });
    render(view(makeRound()));
    expect(await screen.findByText('Badge point earned! 3/9 clarity points verified')).toBeInTheDocument();
    expect(badge.getRoundBadge).toHaveBeenCalledWith('r1');
  });

  it('earned at nine: the full-badge message shows', async () => {
    badge.getRoundBadge.mockResolvedValue({ earned: true, count: 9 });
    render(view(makeRound()));
    expect(await screen.findByText('Full badge earned! 9/9 clarity points verified')).toBeInTheDocument();
  });

  it('the Speaker is told they verified the Listener; the Listener is not', async () => {
    badge.getRoundBadge.mockResolvedValue({ earned: true, count: 1 });
    const speaker = render(view(makeRound()));
    expect(await screen.findByText(/You verified Tessa on a clarity point/)).toBeInTheDocument();
    speaker.unmount();
    render(view(makeRound(), 'user-id-2'));
    await screen.findByText('Badge point earned! 1/9 clarity points verified');
    expect(screen.queryByText(/You verified/)).toBeNull();
  });

  it('not earned: no message, the 10/10 view shows', async () => {
    badge.getRoundBadge.mockResolvedValue({ earned: false, count: 2 });
    render(view(makeRound()));
    await waitFor(() => expect(badge.getRoundBadge).toHaveBeenCalled());
    expect(screen.getByTestId('listening-verified-10')).toBeInTheDocument();
    expect(screen.queryByText(/Badge point earned|Full badge earned/)).toBeNull();
  });

  it('null (the read failed): no message and the 10/10 view still renders', async () => {
    badge.getRoundBadge.mockResolvedValue(null);
    render(view(makeRound()));
    await waitFor(() => expect(badge.getRoundBadge).toHaveBeenCalled());
    expect(screen.getByTestId('listening-verified-10')).toBeInTheDocument();
    expect(screen.getByText('Tessa understood you perfectly!')).toBeInTheDocument();
    expect(screen.queryByText(/Badge point earned|Full badge earned/)).toBeNull();
  });

  it('no fetch while verified10At is null; it fetches once the server sets it', async () => {
    badge.getRoundBadge.mockResolvedValue({ earned: true, count: 4 });
    const { rerender } = render(view(makeRound({ verified10At: null })));
    expect(screen.getByTestId('listening-verified-10')).toBeInTheDocument();
    expect(badge.getRoundBadge).not.toHaveBeenCalled();
    rerender(view(makeRound({ verified10At: '2026-12-02T10:03:00Z' })));
    expect(await screen.findByText('Badge point earned! 4/9 clarity points verified')).toBeInTheDocument();
    expect(badge.getRoundBadge).toHaveBeenCalledTimes(1);
  });

  it('a response that arrives after the 10/10 view is gone is ignored', async () => {
    let resolve: (b: { earned: boolean; count: number }) => void = () => undefined;
    badge.getRoundBadge.mockReturnValue(new Promise((r) => { resolve = r; }));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unmount } = render(view(makeRound()));
    unmount();
    resolve({ earned: true, count: 5 });
    await Promise.resolve();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
