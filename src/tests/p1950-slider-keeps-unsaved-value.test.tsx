/**
 * P1950: your own slider in a listening round on a bad network. The real round view and the real game; only the
 * server is simulated: `up` ms to reach it, `down` ms for its answer, and it stores numbers in the order they arrive.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';

interface Net { up: number; down?: number; fail?: string }
const h = vi.hoisted(() => ({ read: vi.fn(), byRoot: vi.fn(), send: vi.fn(), end: vi.fn(), toastError: vi.fn(), sentry: vi.fn(), news: null as null | ((r: unknown) => void) }));
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  getConversationListeningState: h.read,
  getListeningRoundByRoot: h.byRoot,
  updateListeningSlider: h.send,
  endListeningRound: h.end,
  onListeningRound: (cb: (r: unknown) => void) => { h.news = cb; return () => undefined; },
  onListeningCheck: () => () => undefined,
}));
vi.mock('@/app/data/chat-calls', () => ({ onChatResync: () => () => undefined }));
vi.mock('@/lib/calls/listening-bell', () => ({ primeListeningBell: vi.fn(), playListeningBell: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: null }), auth: {}, channel: vi.fn() } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: h.toastError }) }));
vi.mock('@sentry/react', async (importOriginal) => ({ ...(await importOriginal<typeof import('@sentry/react')>()), captureMessage: h.sentry }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, sessionChecked: true }) }));
vi.mock('@/app/hooks/use-listening-roster', () => {
  const roster = { selfOptedIn: true, isHost: false, hostId: null, optedInIds: new Set<string>(), rosterLoaded: true, selfRoomMemberId: null, optInFromCall: vi.fn(), setOptInChoice: vi.fn() };
  return { useListeningRoster: () => roster };
});

import { useListeningGame } from '@/app/hooks/use-listening-game';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';

const round = (over: Partial<ListeningRound> = {}): ListeningRound => ({
  id: 'r1', callId: 'c1', conversationId: 'conv1', eventId: 'ev1', threadRootId: 'root1', pointId: null, storyId: null,
  starterId: 'u1', partnerId: 'u2', speakerId: 'u1', listenerId: 'u2', speakerCard: 'speaker', listenerCard: 'listener',
  status: 'active', currentCheckIndex: 1, speakerSlider: 8, listenerSlider: 9, verified10At: null, lastRingBy: null,
  lastRingAt: null, stateVersion: 2, ringSeq: 0, endedBy: null, endReason: null, createdAt: '2026-12-02T10:00:00Z',
  acceptedAt: '2026-12-02T10:00:05Z', endedAt: null, badgeAgreedAt: null, ...over,
});
const check: ListeningCheck = {
  id: 'k1', roundId: 'r1', conversationId: 'conv1', checkIndex: 1, askedBy: 'u1', speakerId: 'u1', listenerId: 'u2',
  speakerAnswered: true, listenerAnswered: true, speakerRating: 8, listenerRating: 9, verifiedUnderstanding: 8, ratingGap: 1,
  revealedAt: '2026-12-02T10:01:00Z', createdAt: '2026-12-02T10:00:00Z',
};

let nets: Net[];
let server: ListeningRound;
const AUTHORS = {};
function Call() {
  const game = useListeningGame({ conversationId: 'conv1', eventId: 'ev1', inCall: true, userId: 'u1', userName: 'Elif', authorNames: AUTHORS as Record<string, string> });
  return (
    <MemoryRouter>
      <ListeningGameContext.Provider value={{ game, openThreadInCall: vi.fn(), startFromPoint: vi.fn() } as never}>
        <button onClick={() => void game.endRound('r1')}>end now</button>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u1" authors={{}} onBackToChat={vi.fn()} />
      </ListeningGameContext.Provider>
    </MemoryRouter>
  );
}
const slider = () => screen.getByRole('slider');
const now = () => Number(slider().getAttribute('aria-valuenow'));
const note = () => screen.queryByTestId('listening-slider-unsaved')?.textContent ?? '';
const moveTo = (v: number) => {
  for (let i = 0; i < 10 && now() !== v; i++) fireEvent.keyDown(slider(), { key: v < now() ? 'ArrowLeft' : 'ArrowRight' });
  expect(now()).toBe(v);
};
/** In short steps, as in a browser: React handles each answer before the next timer runs. */
async function wait(ms: number, each: () => void = () => undefined): Promise<void> {
  for (let left = ms; left > 0; left -= 50) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(50, left)); });
    each();
  }
}
/** Every number shown while nobody touches the slider, repeats left out. */
async function untouched(ms: number): Promise<number[]> {
  const seen = [now()];
  await wait(ms, () => { if (now() !== seen[seen.length - 1]) seen.push(now()); });
  return seen;
}

beforeEach(async () => {
  vi.useFakeTimers();
  nets = [];
  server = round();
  h.read.mockReset().mockImplementation(async () => ({ rounds: [server], checksByRound: new Map([['r1', [check]]]) }));
  h.toastError.mockReset();
  h.sentry.mockReset();
  h.send.mockReset().mockImplementation((_id: string, value: number) => {
    const net = nets.shift() ?? { up: 100, down: 100 };
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        if (net.fail) return reject(new Error(net.fail));
        server = { ...server, speakerSlider: value, stateVersion: server.stateVersion + 1 };
        const answer = server;
        setTimeout(() => resolve(answer), net.down ?? 100);
      }, net.up);
    });
  });
  h.end.mockReset().mockImplementation(async (_id: string, _r: string, final: number | null) => {
    server = { ...server, speakerSlider: final ?? server.speakerSlider, status: 'ended', endedBy: 'u1', stateVersion: server.stateVersion + 1 };
    return server;
  });
  render(<Call />);
  for (let i = 0; i < 50 && !screen.queryByRole('slider'); i++) await wait(10);
  expect(now()).toBe(8);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('P1950: the slider stays where you put it', () => {
  it('good network (control): stays, stored once', async () => {
    moveTo(2);
    expect(await untouched(12_000)).toEqual([2]);
    expect(server.speakerSlider).toBe(2);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('a save that fails: stays, is sent again, and is stored', async () => {
    nets = [{ up: 200, fail: 'TypeError: Failed to fetch' }];
    moveTo(2);
    expect(await untouched(12_000)).toEqual([2]);
    expect(server.speakerSlider).toBe(2);
  });

  it('a save that takes 6 s: the slider never moves by itself', async () => {
    nets = [{ up: 3000, down: 3000 }];
    moveTo(2);
    expect(await untouched(12_000)).toEqual([2]);
    expect(server.speakerSlider).toBe(2);
  });

  it('two moves on a slow network: the last number is on screen and stored', async () => {
    nets = [{ up: 1500 }, { up: 100 }];
    moveTo(5);
    await wait(500);
    moveTo(2);
    expect(await untouched(12_000)).toEqual([2]);
    expect(server.speakerSlider).toBe(2);
  });

  it('"call ending" while the call goes on is a locked row: tried again', async () => {
    nets = [{ up: 100, fail: 'listening_game: call ending' }];
    moveTo(2);
    expect(await untouched(12_000)).toEqual([2]);
    expect(server.speakerSlider).toBe(2);
  });

  it('a change made on your other device still shows once your number is stored', async () => {
    moveTo(2);
    await wait(1000);
    server = { ...server, speakerSlider: 6, stateVersion: server.stateVersion + 1 };
    act(() => h.news?.(server));
    expect(now()).toBe(6);
  });

  it('ending the round while a number is not stored sends it with the end', async () => {
    nets = Array.from({ length: 9 }, () => ({ up: 50, fail: 'TypeError: Failed to fetch' }));
    moveTo(3);
    await wait(1000);
    await act(async () => { fireEvent.click(screen.getByText('end now')); await vi.advanceTimersByTimeAsync(10); });
    expect(server).toMatchObject({ status: 'ended', speakerSlider: 3 });
    const sent = h.send.mock.calls.length;
    await wait(30_000);
    expect(h.send).toHaveBeenCalledTimes(sent);
  });

  it('a move that makes both 10 takes the slider away before its pause: the 10 is still sent', async () => {
    server = round({ listenerSlider: 10, stateVersion: 3 });
    act(() => h.news?.(server));
    moveTo(9);
    await wait(1000);
    act(() => { fireEvent.keyDown(slider(), { key: 'ArrowRight' }); });
    expect(screen.queryByRole('slider')).toBeNull();
    await wait(1000);
    expect(server.speakerSlider).toBe(10);
  });

  it('outside the call: ending the round sends the number not stored yet, and nothing after', async () => {
    cleanup();
    h.byRoot.mockResolvedValue({ round: server, checks: [check] });
    render(<MemoryRouter><ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u1" authors={{}} onBackToChat={vi.fn()} /></MemoryRouter>);
    for (let i = 0; i < 50 && !screen.queryByRole('slider'); i++) await wait(10);
    nets = Array.from({ length: 9 }, () => ({ up: 50, fail: 'TypeError: Failed to fetch' }));
    moveTo(3);
    await wait(1000);
    fireEvent.click(screen.getByText('End round')); // asks first
    await act(async () => { fireEvent.click(screen.getAllByText('End round')[0]); await vi.advanceTimersByTimeAsync(10); });
    expect(server).toMatchObject({ status: 'ended', speakerSlider: 3 });
    const sent = h.send.mock.calls.length;
    await wait(30_000);
    expect(h.send).toHaveBeenCalledTimes(sent);
  });

  it('says "Not saved yet" while saves fail, not before, and stops when one lands; no error message pops up', async () => {
    nets = [{ up: 200, fail: 'TypeError: Failed to fetch' }, { up: 200, fail: 'TypeError: Failed to fetch' }];
    moveTo(2);
    await wait(400);
    expect(note()).toBe('');
    await wait(300);
    expect(note()).toBe('Not saved yet');
    await wait(6000);
    expect(note()).toBe('');
    expect(server.speakerSlider).toBe(2);
    expect(h.toastError).not.toHaveBeenCalled();
  });
});
