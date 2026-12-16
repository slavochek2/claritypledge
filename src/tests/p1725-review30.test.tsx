/**
 * P1725 review 30: a read that answers after the call changed is dropped; switching calls starts from nothing.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useListeningGame } from '@/app/hooks/use-listening-game';
import { useListeningLoader } from '@/app/hooks/use-listening-sync';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';

type Snapshot = { rounds: ListeningRound[]; checksByRound: Map<string, ListeningCheck[]> };
const h = vi.hoisted(() => ({ read: vi.fn() }));

vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  getConversationListeningState: h.read,
  onListeningRound: () => () => undefined,
  onListeningCheck: () => () => undefined,
}));
vi.mock('@/app/data/chat-calls', () => ({ onChatResync: () => () => undefined }));
vi.mock('@/lib/calls/listening-bell', () => ({ primeListeningBell: vi.fn(), playListeningBell: vi.fn() }));
vi.mock('@/app/hooks/use-listening-roster', () => {
  const roster = { selfOptedIn: true, isHost: false, hostId: null, optedInIds: new Set<string>(), rosterLoaded: true, selfRoomMemberId: null, optInFromCall: vi.fn(), setOptInChoice: vi.fn() };
  return { useListeningRoster: () => roster };
});
vi.mock('@/app/hooks/use-listening-actions', () => ({ useListeningActions: () => ({}) }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const AUTHORS = {};

function makeRound(conversationId: string, overrides: Partial<ListeningRound> = {}): ListeningRound {
  return {
    id: `r-${conversationId}`, callId: 'call1', conversationId, eventId: 'ev1', threadRootId: 'root1', pointId: null, storyId: null,
    starterId: 'u1', partnerId: 'u2', speakerId: 'u1', listenerId: 'u2', speakerCard: 'speaker', listenerCard: 'listener',
    status: 'active', currentCheckIndex: 1, speakerSlider: null, listenerSlider: null, verified10At: null, lastRingBy: null,
    lastRingAt: null, stateVersion: 1, ringSeq: 0, endedBy: null, endReason: null, createdAt: '2026-12-02T10:00:00Z',
    acceptedAt: '2026-12-02T10:00:05Z', endedAt: null,
    badgeAgreedAt: null,
    ...overrides,
  };
}

interface Deferred { resolve: (s: Snapshot) => void }
/** One deferred promise per conversation id, created when the hook reads it. */
function deferReads(): (id: string) => Deferred {
  const byId: Record<string, Deferred> = {};
  h.read.mockImplementation((id: string) => new Promise<Snapshot>((resolve) => { byId[id] = { resolve }; }));
  return (id) => {
    const d = byId[id];
    if (!d) throw new Error(`no read for ${id}`);
    return d;
  };
}
const snap = (rounds: ListeningRound[]): Snapshot => ({ rounds, checksByRound: new Map() });

function renderGame(conversationId: string) {
  return renderHook(
    ({ id }) => useListeningGame({ conversationId: id, eventId: 'ev1', inCall: true, userId: 'u1', userName: 'Elif', authorNames: AUTHORS }),
    { initialProps: { id: conversationId } },
  );
}

describe('P1725 review 30', () => {
  it('Review 30: a late read for the old call is dropped after the call changed', async () => {
    const reads = deferReads();
    const { result, rerender } = renderGame('c1');
    rerender({ id: 'c2' });
    await act(async () => { reads('c1').resolve(snap([makeRound('c1')])); });
    await act(async () => { reads('c2').resolve(snap([])); });
    // HEAD: no liveConversation check, so c1's open round is merged into state (and c2's empty read does not remove it).
    expect(result.current.rounds).toEqual([]);
    expect(result.current.openRound).toBeNull();
  });

  it('Review 30: switching calls clears the open round at once, before the new call loads', async () => {
    const reads = deferReads();
    const { result, rerender } = renderGame('c1');
    await act(async () => { reads('c1').resolve(snap([makeRound('c1')])); });
    expect(result.current.openRound?.id).toBe('r-c1');
    rerender({ id: 'c2' });
    // HEAD: the effect only reset state when disabled, so c1's round stays until c2's read resolves.
    expect(result.current.openRound).toBeNull();
    expect(result.current.rounds).toEqual([]);
  });

  it('Review 31: A, B, back to A: the first visit\'s late read does not show its round in the second visit', async () => {
    // Review 31: a check on the call id alone let the first visit's read through on return to the same call.
    const reads = deferReads();
    const { result, rerender } = renderGame('c1');
    const firstVisit = reads('c1');
    rerender({ id: 'c2' });
    rerender({ id: 'c1' });
    const secondVisit = reads('c1');
    expect(secondVisit).not.toBe(firstVisit);
    await act(async () => { firstVisit.resolve(snap([makeRound('c1')])); });
    expect(result.current.openRound).toBeNull();
    expect(result.current.rounds).toEqual([]);
    await act(async () => { secondVisit.resolve(snap([makeRound('c1')])); });
    expect(result.current.openRound?.id).toBe('r-c1');
  });

  it('Review 32: a loader made for the earlier call, called after the switch (a late Start recovery), reads nothing', async () => {
    // Review 32: the visit counter alone let the old call's loader read under the new visit and show its round here.
    h.read.mockResolvedValue(snap([makeRound('c1')]));
    const setRounds = vi.fn();
    const ref = <T,>(current: T) => ({ current });
    const opts = {
      enabled: true, seenRingSeq: ref(new Map<string, number>()), prevRoundStatus: ref(new Map<string, ListeningRound['status']>()),
      staleWhileHiddenRef: ref(false), pendingSliderRef: ref(null), lastFlushedSliderRef: ref(null), sliderWriteSeqRef: ref(0),
      setRounds, setChecksByRound: vi.fn(),
    };
    const { result, rerender } = renderHook(({ id }) => useListeningLoader({ ...opts, conversationId: id }), { initialProps: { id: 'c1' } });
    const loadForC1 = result.current.loadState;
    await act(async () => { await loadForC1(); });
    expect(setRounds).toHaveBeenCalledTimes(1);
    rerender({ id: 'c2' });
    h.read.mockClear();
    setRounds.mockClear();
    await act(async () => { await loadForC1(); });
    expect(h.read).not.toHaveBeenCalled();
    expect(setRounds).not.toHaveBeenCalled();
  });

  it('Review 30: guard, the current call read still shows its round', async () => {
    const reads = deferReads();
    const { result } = renderGame('c1');
    await act(async () => { reads('c1').resolve(snap([makeRound('c1')])); });
    expect(result.current.openRound?.id).toBe('r-c1');
    expect(result.current.rounds).toHaveLength(1);
  });
});
