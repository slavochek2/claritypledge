/**
 * P1857 D81 (review round 4): the thread of a request answered Not now reads the answer's words once, and never in a hidden
 * tab (metered-services rule 3); it reads them when the tab is shown.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ round: vi.fn(), reason: vi.fn(), told: null as ((r: unknown) => void) | null }));

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  getListeningRoundByRoot: h.round,
  getListeningDeclineReason: h.reason,
  onListeningRound: (cb: (r: unknown) => void) => { h.told = cb; return () => {}; },
  onListeningCheck: () => () => {},
}));

import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';

const ME = 'user-id-1234';
const declined = {
  id: 'round-id-1', conversationId: 'c1', callId: 'call-id-1', threadRootId: 'm1', speakerId: ME, listenerId: 'user-id-2', partnerId: 'user-id-2',
  pointId: null, storyId: null, status: 'declined', endedBy: 'user-id-2', createdAt: '2026-01-01T00:00:00Z',
};

function tabHidden(is: boolean) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (is ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => { cleanup(); tabHidden(false); vi.clearAllMocks(); });

describe('the words of a Not now in the request\'s thread', () => {
  it('a hidden tab reads nothing; shown, it reads once, also after hiding and showing again', async () => {
    h.round.mockResolvedValue({ round: { ...declined, status: 'pending', endedBy: null }, checks: [] });
    h.reason.mockResolvedValue('in ten minutes');
    await act(async () => { render(<ListeningRoundThreadView conversationId="c1" rootId="m1" viewerId={ME} authors={{}} onBackToChat={vi.fn()} />); });
    // The other person answers while this tab is hidden; the call stays connected, so the answer arrives.
    act(() => tabHidden(true));
    await act(async () => { h.told?.(declined); });
    expect(h.reason).not.toHaveBeenCalled();
    await act(async () => { tabHidden(false); });
    expect(h.reason).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/in ten minutes/)).toBeInTheDocument();
    await act(async () => { tabHidden(true); });
    await act(async () => { tabHidden(false); });
    expect(h.reason).toHaveBeenCalledTimes(1);
  });
});
