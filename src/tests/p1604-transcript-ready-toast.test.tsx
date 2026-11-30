/**
 * P1604 final-look batch: after Stop, when the transcript is ready and the person is elsewhere in the app, a toast "Transcript
 * ready" with an Open action to the thread (or to session history when the room belongs to no chat). No push, no email.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';

const states = vi.hoisted(() => ({ next: new Map<string, { state: string; chatName: string | null }>() }));
const thread = vi.hoisted(() => vi.fn());
const toastFn = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: toastFn }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, sessionChecked: true }) }));
vi.mock('@/app/data/room-transcription-state', () => ({
  getMyRoomStates: vi.fn(async (ids: string[]) => new Map(ids.filter((i) => states.next.has(i)).map((i) => [i, states.next.get(i)]))),
}));
vi.mock('@/app/data/transcript-thread', () => ({ getMyTranscriptThread: thread }));
// Changed (P1711 review round 20, Codex 2; round 21, Codex 1): the watcher asks only which rooms ended, in one read.
// Changed (round 22, Codex 1): the read is `readRoomEnds` and also names gone rooms; by default every room asked about ended.
vi.mock('@/app/data/transcribe-capture-status', () => ({
  readRoomEnds: vi.fn(async (ids: string[]) => ({ ended: new Set(ids), gone: new Set<string>() })),
}));

import { TranscriptReadyWatcher } from '@/app/components/session/transcript-ready-watcher';
import { watchTranscript, readWatched, forgetTranscript, TRANSCRIPT_READY_TOAST, TRANSCRIPT_READY_OPEN } from '@/app/components/session/transcript-watch';

let where = '';
function Where() { where = useLocation().pathname; return null; }
const mount = (path = '/feed') => render(<MemoryRouter initialEntries={[path]}><TranscriptReadyWatcher /><Where /></MemoryRouter>);
const tick = async (ms = 15_100) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  states.next.clear();
  thread.mockReset().mockResolvedValue({ conversationId: 'chat-1', rootMessageId: 'root-1' });
  toastFn.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('the transcript-ready toast', () => {
  it('says "Transcript ready" with an Open action to the thread, once, when the text turns ready', async () => {
    watchTranscript('r1', 'u1');
    states.next.set('r1', { state: 'processing', chatName: 'Ada' });
    mount();
    await tick();
    expect(toastFn, 'still processing: nothing yet').not.toHaveBeenCalled();
    states.next.set('r1', { state: 'ready', chatName: 'Ada' });
    await tick();
    expect(toastFn).toHaveBeenCalledTimes(1);
    expect(toastFn.mock.calls[0][0]).toBe(TRANSCRIPT_READY_TOAST);
    expect(TRANSCRIPT_READY_TOAST).toBe('Transcript ready');
    const action = toastFn.mock.calls[0][1].action;
    expect(action.label).toBe(TRANSCRIPT_READY_OPEN);
    act(() => action.onClick());
    expect(where).toBe('/chats/c/chat-1/t/root-1');
    await tick();
    expect(toastFn, 'not again').toHaveBeenCalledTimes(1);
    expect(readWatched('u1')).toEqual([]);
  });

  it('a room that belongs to no chat opens session history', async () => {
    thread.mockResolvedValue(null);
    watchTranscript('r2', 'u1');
    states.next.set('r2', { state: 'ready', chatName: null });
    mount();
    await tick();
    act(() => toastFn.mock.calls[0][1].action.onClick());
    expect(where).toBe('/sessions');
  });

  it('no toast when the person is already in that chat (the waiting line going away is the signal)', async () => {
    watchTranscript('r1', 'u1');
    states.next.set('r1', { state: 'ready', chatName: 'Ada' });
    mount('/chats/c/chat-1');
    await tick();
    expect(toastFn).not.toHaveBeenCalled();
    expect(readWatched('u1'), 'and it is forgotten').toEqual([]);
  });

  it('a failed or empty result is forgotten without a toast', async () => {
    watchTranscript('r3', 'u1'); watchTranscript('r4', 'u1');
    states.next.set('r3', { state: 'failed', chatName: null });
    states.next.set('r4', { state: 'none', chatName: null });
    mount();
    await tick();
    // Changed (P1711 review round 23, Codex 2): an ended room reading none is let go at the check after the one that first
    // found it ended, since it may have ended (and queued its transcript) between that check's two reads.
    expect(readWatched('u1').map((w) => w.roomId), 'failed goes at once; the ended none room waits one check').toEqual(['r4']);
    await tick();
    expect(toastFn).not.toHaveBeenCalled();
    expect(readWatched('u1')).toEqual([]);
  });

  // New (P1711 review round 23, Codex 2): the room ends between the status read (none: still live) and the room read
  // (ended); its transcript was queued as it ended, so the next check sees it and tells.
  it('a room that ends between the two reads of a check is still told about once its transcript is ready', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    watchTranscript('r18', 'u1');
    states.next.set('r18', { state: 'none', chatName: null });
    batch.mockImplementationOnce(async (ids: string[]) => {
      const answer = new Map(ids.map((id) => [id, states.next.get(id)]));
      states.next.set('r18', { state: 'ready', chatName: null }); // the room ends right after this read
      return answer;
    });
    mount();
    await tick();
    expect(readWatched('u1').map((w) => w.roomId), 'kept, though the room read already says ended').toEqual(['r18']);
    await tick();
    expect(toastFn).toHaveBeenCalledTimes(1);
  });

  // New (P1711 review round 19, Codex 2): the batch read was sent while visible and answered after the tab was hidden.
  it.each(['ready', 'none'])('a %s answer that arrives in a hidden tab sends no follow-up read, and is read again once shown', async (state) => {
    const roomState = (await import('@/app/data/transcribe-capture-status')).readRoomEnds as unknown as ReturnType<typeof vi.fn>;
    roomState.mockClear();
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    let answer: () => void = () => {};
    batch.mockImplementationOnce((ids: string[]) => new Promise((resolve) => {
      answer = () => resolve(new Map(ids.map((i) => [i, { state, chatName: null }])));
    }));
    watchTranscript('r5', 'u1');
    mount();
    await tick(); // the read goes while the tab is visible
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => answer());
    expect(thread).not.toHaveBeenCalled();
    expect(roomState).not.toHaveBeenCalled();
    expect(readWatched('u1'), 'still watched').toHaveLength(1);
    hidden.mockRestore();
    states.next.set('r5', { state, chatName: null });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await tick(0);
    // Changed (P1711 review round 23, Codex 2): an ended room reading none is let go at the check after the one that found
    // it ended, so for none the room read is the proof of the re-read, and one more check lets it go.
    if (state === 'none') {
      expect(roomState, 'read again once shown').toHaveBeenCalledTimes(1);
      await tick();
    }
    expect(readWatched('u1'), 'read again once shown').toEqual([]);
  });

  // New (P1711 review round 20, Gemini 1): a failed answer needs no read, so it is let go even in a hidden tab, and a room
  // after it in the same answer is still kept for the next visible tick.
  it('a failed answer that arrives in a hidden tab is let go at once; a ready one beside it waits', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    let answer: () => void = () => {};
    batch.mockImplementationOnce(() => new Promise((resolve) => {
      answer = () => resolve(new Map([['r6', { state: 'ready', chatName: null }], ['r7', { state: 'failed', chatName: null }]]));
    }));
    watchTranscript('r6', 'u1'); watchTranscript('r7', 'u1');
    mount();
    await tick();
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => answer());
    expect(readWatched('u1').map((w) => w.roomId)).toEqual(['r6']);
    expect(thread).not.toHaveBeenCalled();
    hidden.mockRestore();
  });

  // New (P1711 review round 21, Codex 1): several rooms reading none cost one room read between them, not one each.
  it('two rooms still reading none are checked in one read', async () => {
    const ended = (await import('@/app/data/transcribe-capture-status')).readRoomEnds as unknown as ReturnType<typeof vi.fn>;
    ended.mockClear().mockImplementationOnce(async () => ({ ended: new Set<string>(), gone: new Set<string>() }));
    watchTranscript('r8', 'u1'); watchTranscript('r9', 'u1');
    states.next.set('r8', { state: 'none', chatName: null });
    states.next.set('r9', { state: 'none', chatName: null });
    mount();
    await tick();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(ended.mock.calls[0][0]).toEqual(['r8', 'r9']);
    expect(readWatched('u1').map((w) => w.roomId), 'both live: both kept').toEqual(['r8', 'r9']);
  });

  // New (round 21, Codex 2): a check still out when the next tick comes is not doubled, so one ready room tells once.
  // Changed (review round 29, Codex 4): the check waited on the thread lookup, which gives up after 10 s, so it was over
  // before the next tick came and the test passed without the guard. The status read is the slow part now: still out
  // at the next tick and at a return to the tab, inside the check's 30 s limit.
  it('a slow check is not doubled by the next tick: one status read, one thread lookup, one toast', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    let answer: (v: unknown) => void = () => {};
    batch.mockClear().mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    watchTranscript('r10', 'u1');
    mount();
    await tick();   // 15 s: the first check waits on the status read
    await tick();   // 30 s: the next tick comes while it is still out
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => answer(new Map([['r10', { state: 'ready', chatName: null }]])));
    await tick(0);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(thread).toHaveBeenCalledTimes(1);
    expect(toastFn).toHaveBeenCalledTimes(1);
  });

  // New (round 21, Codex 2): leaving this page while the lookup is out keeps the watch, so the next page still tells.
  it('leaving while the thread lookup is out keeps the watch for the next check', async () => {
    let answer: (v: unknown) => void = () => {};
    thread.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    watchTranscript('r11', 'u1');
    states.next.set('r11', { state: 'ready', chatName: null });
    const view = mount();
    await tick();
    view.unmount();
    await act(async () => answer({ conversationId: 'chat-1', rootMessageId: 'root-1' }));
    expect(toastFn, 'not told by the page that left').not.toHaveBeenCalled();
    expect(readWatched('u1').map((w) => w.roomId), 'still watched').toEqual(['r11']);
    mount();
    await tick();
    expect(toastFn, 'told by the next page').toHaveBeenCalledTimes(1);
  });

  // New (round 22, Codex 1): a room the status read gives no answer for (deleted, or the seat removed) goes into the one
  // room read, and is let go only when that read finds it gone; one that still exists may yet turn ready, so it is kept.
  it('a room with no status answer is let go once the room read finds it gone; one that exists is kept', async () => {
    const ends = (await import('@/app/data/transcribe-capture-status')).readRoomEnds as unknown as ReturnType<typeof vi.fn>;
    ends.mockClear().mockImplementationOnce(async () => ({ ended: new Set(['r13']), gone: new Set(['r12']) }));
    watchTranscript('r12', 'u1'); watchTranscript('r13', 'u1');
    mount();
    await tick();
    expect(ends).toHaveBeenCalledTimes(1);
    expect(ends.mock.calls[0][0]).toEqual(['r12', 'r13']);
    expect(readWatched('u1').map((w) => w.roomId)).toEqual(['r13']);
  });

  // New (round 22, Codex 2): a check that never answers no longer holds every later one.
  it('a check that never answers is given up after 30 s, and a later tick checks again', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    batch.mockImplementationOnce(() => new Promise(() => {}));
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    watchTranscript('r14', 'u1');
    states.next.set('r14', { state: 'ready', chatName: null });
    mount();
    await tick();          // the first check stalls
    await tick(30_000);    // its deadline passes
    // Changed (review round 26, Codex 2): after a check given up, 2 or 3 ticks are passed up, so the next check comes at
    // the fourth tick at the latest, not the first.
    await tick(15_000 * 4);
    expect(toastFn).toHaveBeenCalledTimes(1);
    quiet.mockRestore();
  });

  // New (round 23, Gemini 1): a check given up at its deadline that gets its answer later sends nothing more, so it does
  // not run its reads alongside the next check.
  it('a check given up at its deadline sends no follow-up read when its answer comes late', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    let late: (v: Map<string, { state: string; chatName: null }>) => void = () => {};
    batch.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    watchTranscript('r16', 'u1');
    mount();
    await tick();          // the first check stalls
    await tick(30_000);    // given up
    thread.mockClear();
    await act(async () => late(new Map([['r16', { state: 'ready', chatName: null }]])));
    expect(thread, 'the abandoned check looks nothing up').not.toHaveBeenCalled();
    expect(readWatched('u1').map((w) => w.roomId), 'the watch waits for a live check').toEqual(['r16']);
    quiet.mockRestore();
  });

  // New (round 23, Gemini 2): the tab hidden while the thread lookup is out keeps the watch; the toast comes on return.
  it('a tab hidden during the thread lookup keeps the watch, and tells once it is visible again', async () => {
    let answer: (v: unknown) => void = () => {};
    thread.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    watchTranscript('r17', 'u1');
    states.next.set('r17', { state: 'ready', chatName: null });
    mount();
    await tick();
    const away = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => answer({ conversationId: 'chat-9', rootMessageId: 'root-9' }));
    expect(toastFn, 'no toast into a hidden tab').not.toHaveBeenCalled();
    expect(readWatched('u1').map((w) => w.roomId)).toEqual(['r17']);
    away.mockRestore();
    await tick();
    expect(toastFn).toHaveBeenCalledTimes(1);
    // Changed (review round 30, Codex 3): the answer that came while hidden is the one used, so no second lookup.
    expect(thread, 'one lookup, not one per return to the tab').toHaveBeenCalledTimes(1);
  });
  // New (review round 31, Gemini 2): a lookup that failed while the tab was hidden is not kept, so the toast shown on the
  // way back has asked again and can open the thread.
  it('a thread lookup that failed while the tab was hidden is asked again once it is visible', async () => {
    let fail: (e: unknown) => void = () => {};
    thread.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    // Changed (round 32, Codex 2): the random part of the backoff held at its lowest, so the wait below is exact.
    const coin = vi.spyOn(Math, 'random').mockReturnValue(0);
    watchTranscript('r18', 'u1');
    states.next.set('r18', { state: 'ready', chatName: null });
    mount();
    await tick();
    const away = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => fail(new Error('offline')));
    expect(toastFn, 'no toast into a hidden tab').not.toHaveBeenCalled();
    away.mockRestore();
    // Changed (round 33, Codex 3): the return to the tab is dispatched too, since the poll checks at once on it; that
    // immediate check must respect the backoff as the next tick does.
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(thread, 'not asked again on the return to the tab').toHaveBeenCalledTimes(1);
    // Changed (round 32, Codex 2): a failed lookup backs off like any failed read, so the return to the tab does not ask
    // again at once; it asks once the backoff (two to three ticks after one failure) has passed.
    await tick();
    expect(thread, 'not asked again inside the backoff').toHaveBeenCalledTimes(1);
    await tick(31_000);
    expect(thread, 'the failed lookup is asked again').toHaveBeenCalledTimes(2);
    expect(toastFn).toHaveBeenCalledTimes(1);
    // Changed (round 32, Gemini 1): the lookup is asked to reject on a failed read, which it otherwise answers as null.
    expect(thread).toHaveBeenCalledWith('r18', { throwOnError: true });
    coin.mockRestore();
  });

  // New (round 32, Gemini 5 and Codex 3): an answer kept for a hidden tab is dropped once the room is no longer watched
  // (another tab let it go), so the same room watched again later is asked afresh.
  it('a kept lookup answer is dropped once another tab lets the room go', async () => {
    watchTranscript('r19', 'u1');
    states.next.set('r19', { state: 'ready', chatName: null });
    let answer: (v: unknown) => void = () => {};
    thread.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    mount();
    await tick();
    const hide = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => answer({ conversationId: 'chat-1', rootMessageId: 'm1' }));
    hide.mockRestore();
    forgetTranscript('r19', 'u1');
    await tick();
    watchTranscript('r19', 'u1');
    await tick();
    expect(thread, 'asked afresh, not answered from the dropped answer').toHaveBeenCalledTimes(2);
  });

  // New (round 33, Gemini 1): a room read kept for a room no longer watched is dropped too, so the same room watched
  // again is not let go on the strength of a read from before.
  it('a room read kept for a room another tab let go does not let the room go when it is watched again', async () => {
    watchTranscript('r20', 'u1');
    states.next.set('r20', { state: 'none', chatName: null });
    mount();
    await tick();
    expect(readWatched('u1').map((w) => w.roomId), 'one ended read alone does not let it go').toEqual(['r20']);
    forgetTranscript('r20', 'u1');
    await tick();
    watchTranscript('r20', 'u1');
    await tick();
    expect(readWatched('u1').map((w) => w.roomId), 'still watched after its first read since').toEqual(['r20']);
  });

  // New (round 22, Codex 6 and Gemini 3): moving between pages keeps one poll, so a check still out is not doubled, and
  // the toast is judged against the page the person is on when it is due.
  it.each([
    ['another page', '/chats/c/chat-9', 1],
    ['the thread\'s own chat', '/chats/c/chat-1', 0],
  ])('moving to %s while the lookup is out starts no second check', async (_, to, toasts) => {
    let answer: (v: unknown) => void = () => {};
    thread.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    batch.mockClear();
    watchTranscript('r15', 'u1');
    states.next.set('r15', { state: 'ready', chatName: null });
    let go: (path: string) => void = () => {};
    function Go() { const navigate = useNavigate(); go = navigate; return null; }
    render(<MemoryRouter initialEntries={['/feed']}><TranscriptReadyWatcher /><Go /></MemoryRouter>);
    await tick();
    act(() => go(to));
    // Changed (review round 25, Codex 1): the lookup now answers within its 10 s deadline, so 5 s here, not a full tick.
    // A check restarted by the move would cancel this one: its toast would not come and the room would stay watched.
    await tick(5_000);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(thread).toHaveBeenCalledTimes(1);
    await act(async () => answer({ conversationId: 'chat-1', rootMessageId: 'root-1' }));
    expect(toastFn).toHaveBeenCalledTimes(toasts);
    expect(readWatched('u1')).toEqual([]);
  });

  // New (P1711 review round 24, Codex 1): ready rooms are looked up side by side, so one lookup that never answers does not
  // hold back the room after it.
  it('a thread lookup that never answers does not hold back the next ready room', async () => {
    thread.mockImplementationOnce(() => new Promise(() => {}));
    watchTranscript('r20', 'u1');
    watchTranscript('r21', 'u1');
    states.next.set('r20', { state: 'ready', chatName: null });
    states.next.set('r21', { state: 'ready', chatName: null });
    // Changed (review round 25, Codex 1): the stalled lookup is now given up 10 s after the first check (at 15 s); the end
    // of this test checks what happens then.
    mount();
    await tick();
    expect(thread).toHaveBeenCalledTimes(2);
    expect(toastFn, 'the second room is told while the first lookup is still out').toHaveBeenCalledTimes(1);
    expect(readWatched('u1').map((w) => w.roomId), 'the stalled room is still waiting').toEqual(['r20']);
    await tick(10_000);
    expect(toastFn, 'given up at 10 s, the stalled room is told too').toHaveBeenCalledTimes(2);
    act(() => toastFn.mock.calls[1][1].action.onClick());
    expect(where, 'with no thread, Open goes to session history').toBe('/sessions');
    expect(readWatched('u1')).toEqual([]);
    await tick();
    expect(thread, 'and its lookup is not sent again').toHaveBeenCalledTimes(2);
  });

  it('a room read that never answers does not hold back a ready room (review round 25, Codex 3)', async () => {
    const ends = (await import('@/app/data/transcribe-capture-status')).readRoomEnds as unknown as ReturnType<typeof vi.fn>;
    ends.mockClear();
    ends.mockImplementationOnce(() => new Promise(() => {}));
    watchTranscript('r30', 'u1');
    watchTranscript('r31', 'u1');
    states.next.set('r30', { state: 'none', chatName: null });
    states.next.set('r31', { state: 'ready', chatName: null });
    mount();
    await tick();
    expect(ends, 'the room read for the unsure room is out').toHaveBeenCalledTimes(1);
    expect(toastFn, 'the ready room is told meanwhile').toHaveBeenCalledTimes(1);
    expect(readWatched('u1').map((w) => w.roomId), 'the unsure room waits').toEqual(['r30']);
  });

  it('watches nothing it was not told about (control)', async () => {
    states.next.set('other', { state: 'ready', chatName: null });
    mount();
    await tick();
    expect(toastFn).not.toHaveBeenCalled();
  });

  // New (review round 26, Codex 1): a lookup that answers after its check was given up still tells, so it is not sent again.
  it('a lookup that answers after its check was given up still tells, and is sent once', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    batch.mockImplementationOnce(() => new Promise((resolve) => {
      setTimeout(() => resolve(new Map([['r50', { state: 'ready', chatName: null }]])), 25_000);
    }));
    thread.mockImplementationOnce(() => new Promise((resolve) => {
      setTimeout(() => resolve({ conversationId: 'chat-1', rootMessageId: 'root-1' }), 8_000);
    }));
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    watchTranscript('r50', 'u1');
    states.next.set('r50', { state: 'ready', chatName: null });
    mount();
    await tick();          // the check starts; its status read answers 25 s later
    await tick(25_000);    // the lookup starts
    await tick(8_000);     // the check's 30 s deadline has passed; the lookup answers
    expect(toastFn, 'told').toHaveBeenCalledTimes(1);
    expect(readWatched('u1'), 'the watch is let go').toEqual([]);
    await tick(15_000 * 6);
    expect(thread, 'the lookup was sent once').toHaveBeenCalledTimes(1);
    quiet.mockRestore();
  });

  // New (review round 26, Codex 3): a failed room needs no room read, so a slow one for another room does not keep it.
  it('a failed room is let go even while a room read for another room never answers', async () => {
    const ends = (await import('@/app/data/transcribe-capture-status')).readRoomEnds as unknown as ReturnType<typeof vi.fn>;
    ends.mockClear();
    ends.mockImplementationOnce(() => new Promise(() => {}));
    watchTranscript('r60', 'u1'); watchTranscript('r61', 'u1');
    states.next.set('r60', { state: 'failed', chatName: null });
    states.next.set('r61', { state: 'none', chatName: null });
    mount();
    await tick();
    expect(ends).toHaveBeenCalledTimes(1);
    expect(readWatched('u1').map((w) => w.roomId)).toEqual(['r61']);
  });

  // New (review round 27, Codex 2): returns to the tab while backing off send nothing, so switching tabs cannot spend the
  // backoff (this overrules round 27, Gemini 1, an immediate check on return).
  it('returns to the tab while backing off send no check', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    batch.mockClear().mockImplementationOnce(() => new Promise(() => {}));
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    watchTranscript('r80', 'u1');
    states.next.set('r80', { state: 'ready', chatName: null });
    mount();
    await tick();          // the first check stalls
    await tick(30_000);    // given up: no check for at least 30 s
    const seen = vi.spyOn(document, 'visibilityState', 'get');
    for (let i = 0; i < 9; i += 1) {
      seen.mockReturnValue('hidden');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      seen.mockReturnValue('visible');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    }
    await tick(100);
    expect(batch, 'only the stalled check').toHaveBeenCalledTimes(1);
    expect(toastFn).not.toHaveBeenCalled();
    seen.mockRestore();
    quiet.mockRestore();
  });

  // New (review round 27, Codex 1): reads that fail at once (the status read answers no rows, the room read nothing) back
  // off like reads that never answer.
  it('reads that fail at once back off too: at most 7 checks in 10 minutes', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    const ends = (await import('@/app/data/transcribe-capture-status')).readRoomEnds as unknown as ReturnType<typeof vi.fn>;
    const usualBatch = batch.getMockImplementation();
    const usualEnds = ends.getMockImplementation();
    batch.mockClear().mockImplementation(async () => new Map());
    ends.mockClear().mockImplementation(async () => null);
    // Changed (review round 28, Gemini 4): the random part held at its lowest, the shortest waits, so the bound is the
    // worst case and not a draw. Each such check is 2 failed requests, the status read and the room read.
    const coin = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      watchTranscript('r90', 'u1');
      mount();
      for (let i = 0; i < 40; i += 1) await tick(15_000);
      expect(batch.mock.calls.length, 'it still tries').toBeGreaterThanOrEqual(3);
      expect(batch.mock.calls.length).toBeLessThanOrEqual(7);
      expect(ends.mock.calls.length).toBeLessThanOrEqual(7);
      expect(readWatched('u1').map((w) => w.roomId), 'kept while nothing answers').toEqual(['r90']);
    } finally {
      batch.mockImplementation(usualBatch!);
      ends.mockImplementation(usualEnds!);
      coin.mockRestore();
    }
  });

  // New (review round 28, Codex 1 and Gemini 2): a room read that fails while the status read works backs off too, and so
  // does a status read that answers no rows while the room read works.
  it('one read failing at once, either one, backs off: at most 7 checks in 10 minutes', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    const ends = (await import('@/app/data/transcribe-capture-status')).readRoomEnds as unknown as ReturnType<typeof vi.fn>;
    const usualBatch = batch.getMockImplementation();
    const usualEnds = ends.getMockImplementation();
    const coin = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      for (const failing of ['room read', 'status read'] as const) {
        cleanup();
        localStorage.clear();
        states.next.clear();
        if (failing === 'room read') {
          states.next.set('r91', { state: 'none', chatName: null }); // an open room: the room read decides
          ends.mockClear().mockImplementation(async () => null);
        } else {
          ends.mockClear().mockImplementation(async () => ({ ended: new Set<string>(), gone: new Set<string>() }));
        }
        batch.mockClear();
        watchTranscript('r91', 'u1');
        mount();
        for (let i = 0; i < 40; i += 1) await tick(15_000);
        expect(batch.mock.calls.length, `${failing}: it still tries`).toBeGreaterThanOrEqual(3);
        expect(batch.mock.calls.length, failing).toBeLessThanOrEqual(7);
        expect(readWatched('u1').map((w) => w.roomId), `${failing}: kept`).toEqual(['r91']);
      }
    } finally {
      batch.mockImplementation(usualBatch!);
      ends.mockImplementation(usualEnds!);
      coin.mockRestore();
    }
  });

  // New (review round 29, Codex 2): a room the room read keeps failing on, whose status answer comes while hidden, is left
  // for a visible check and not read, so that answer ends no backoff.
  it('a status answer while hidden that leaves a failing room unread does not end its backoff', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    const ends = (await import('@/app/data/transcribe-capture-status')).readRoomEnds as unknown as ReturnType<typeof vi.fn>;
    const usualEnds = ends.getMockImplementation();
    const coin = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    try {
      ends.mockImplementation(async () => null);
      states.next.set('r97', { state: 'none', chatName: null });
      watchTranscript('r97', 'u1');
      mount();
      await tick();                // 15 s: the room read fails; no check before 52.5 s
      await tick(45_000);          // 60 s: fails again; no check before 127.5 s
      batch.mockImplementationOnce(() => new Promise((resolve) => {
        setTimeout(() => resolve(new Map([['r97', { state: 'none', chatName: null }]])), 5_000);
      }));
      await tick(75_000);          // the check at 135 s starts; its status read answers 5 s later
      seen.mockReturnValue('hidden');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await tick(6_000);           // answered while hidden: the room is left unread
      seen.mockReturnValue('visible');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await tick(1_000);           // the return checks; the room read fails a third time in a row: 8.5 intervals
      batch.mockClear();
      await tick(60_000);
      expect(batch, 'still backing off: a reset streak would check again after 2.5 intervals').not.toHaveBeenCalled();
    } finally {
      ends.mockImplementation(usualEnds!);
      coin.mockRestore();
      seen.mockRestore();
    }
  });

  // New (review round 28, Gemini 1 and Codex 2): a status read that fails after the tab was hidden does not end a backoff.
  it('a failed status read answered while hidden does not end a backoff', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    const usual = batch.getMockImplementation();
    const coin = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    try {
      batch.mockImplementationOnce(() => new Promise(() => {}));
      watchTranscript('r95', 'u1');
      mount();
      await tick();                // the first check, at 15 s, stalls
      await tick(30_000);          // given up at 45 s: no check before 82.5 s
      batch.mockImplementationOnce(() => new Promise((resolve) => { setTimeout(() => resolve(new Map()), 5_000); }));
      await tick(45_000);          // the check at 90 s starts; its status read fails 5 s later
      seen.mockReturnValue('hidden');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await tick(6_000);           // it answers no rows while hidden
      // Changed (review round 29, Gemini 2): the failed answer while hidden is a second failure in a row, so the return
      // to the tab does not check at once either; no check before 95 + 4.5 intervals = 162.5 s.
      batch.mockClear();
      seen.mockReturnValue('visible');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await tick(60_000);
      expect(batch, 'the return and the minute after it send nothing').not.toHaveBeenCalled();
    } finally {
      batch.mockImplementation(usual!);
      coin.mockRestore();
      quiet.mockRestore();
      seen.mockRestore();
    }
  });

  // New (review round 27, Gemini 2): ticks with nothing watched send nothing, so they do not end a backoff.
  it('ticks with nothing to check do not end a backoff', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    const usual = batch.getMockImplementation();
    const coin = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      batch.mockImplementationOnce(() => new Promise((resolve) => {
        setTimeout(() => resolve(new Map([['r81', { state: 'ready', chatName: null }]])), 25_000);
      }));
      thread.mockImplementationOnce(() => new Promise((resolve) => {
        setTimeout(() => resolve({ conversationId: 'chat-1', rootMessageId: 'root-1' }), 8_000);
      }));
      watchTranscript('r81', 'u1');
      mount();
      await tick();
      await tick(33_000);          // given up once; its late lookup tells, so nothing is watched
      expect(readWatched('u1')).toEqual([]);
      await tick(15_000 * 4);      // the passed-up ticks, then ticks with nothing to check
      batch.mockClear().mockImplementation(() => new Promise(() => {}));
      watchTranscript('r82', 'u1');
      // Second stall in a row: no check for 67.5 s after it is given up (4 intervals plus half of one, the random part held
      // at one half), so the next check is 105 s after the first; had the empty ticks ended the backoff, it would wait 2.5
      // intervals, and come 75 s after the first. The first comes within 15 s of here, so 97 s tells the two apart.
      await tick(15_000 * 6 + 7_000);
      expect(batch.mock.calls.length, 'a second check given up in a row waits longer').toBe(1);
    } finally {
      batch.mockImplementation(usual!);
      coin.mockRestore();
      quiet.mockRestore();
    }
  });

  // New (review round 26, Codex 2): a server that stops answering gets a bounded number of checks (metered-services rule 4).
  it('status reads that never answer back off: at most 7 checks in 10 minutes, not one every 30 s', async () => {
    const batch = (await import('@/app/data/room-transcription-state')).getMyRoomStates as unknown as ReturnType<typeof vi.fn>;
    const usual = batch.getMockImplementation();
    batch.mockClear().mockImplementation(() => new Promise(() => {}));
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Changed (review round 29, Gemini 3): the random part held at its lowest, so the bound is the worst case.
    const coin = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      watchTranscript('r70', 'u1');
      mount();
      for (let i = 0; i < 40; i += 1) await tick(15_000);
      expect(batch.mock.calls.length, 'it still tries').toBeGreaterThanOrEqual(3);
      expect(batch.mock.calls.length).toBeLessThanOrEqual(7);
    } finally {
      batch.mockImplementation(usual!);
      quiet.mockRestore();
      coin.mockRestore();
    }
  });
});
