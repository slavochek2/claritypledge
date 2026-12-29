/**
 * P1711 (founder, 2026-11-27): in a call, one person starts transcribing for everyone. The others join automatically, once
 * per room and never again after they stop; anyone stopping stops it for everyone; the joiner's bar names the starter.
 * Review round 114 added: the join targets the room it saw; stopping counts any one recorder's stop (three people too), never
 * someone leaving the call, and survives the part being mounted again. Round 115 added: a drop settles after GRACE_MS, so a
 * leave shown a moment after the read still counts as a leave; a stop alongside a leave still stops; a joiner sees a stop
 * that came before its next read. Round 116 added: a stop between two reads by someone who joined after the first; a rejoin
 * taking back a waiting stop; a stop waiting while the tab is hidden; no stop after the part goes; no join while recording
 * elsewhere.
 *
 * Test change (round 115): the stop cases advance fake timers by the grace, because a stop settles after it.
 * Test change (round 116): the stop cases drive the read's count of who stopped instead of who is still recording.
 * Test change (round 117): the read now names who records and who stopped (recordingIds, stoppedIds) and the hook takes
 * the people in the call and this person's own capture room (myRoomId) instead of a head count and a recording flag.
 * Every case keeps its meaning; its inputs are written in ids, because a count could not tell a stop from someone outside
 * the call or a seat the server ended later (Codex 3, Opus 3 and 5), and the room from the next read came too late (Gemini
 * 2, Opus 1 and 4). Round 117 added the cases marked so: no join of a recording by someone outside the call, none from a
 * hidden tab or with the call's microphone lost, a Stop right after starting not undone, and the stops that do not count.
 * Test change (round 118): the input gained `muted` (false in the base, so every earlier case keeps its meaning). Round 118
 * added: no join while this person has muted the call, then a join once they unmute (Codex 3); a stop by someone outside the
 * call who joins it during the grace does not count (Codex 2); a tile with no name yet gives way to the read's name (Gemini 5).
 * Opus 1: someone whose seat ended because they left the call is not a stop once they are back, and the call ending lets
 * its rooms be joined again. Opus 4 (branches no case bound): no join while this person records from another device;
 * this person's own seat in the list of who stopped; who had stopped before a person recording since before the call;
 * a stop in an earlier room not hiding one in this room.
 * Round 119 (GLM 1, 2, 3): what a failed start tells this person; no join while a start is underway; the read's name stands
 * in for a tile with no name only when the read names that recorder.
 * Round 120 (Codex 1, 2, 3, 5): a leave while this device reconnects, and its control; no join while reconnecting; a return
 * is seeing someone begin recording again, or a read asked for after they came back still listing their seat (Opus 1: a
 * blip keeps the seat), never a read sent before; both start failure paths.
 * Round 121 (Codex 1, 2, 3; GLM 3): a read sent before the return is no return even when it first shows the old seat; a
 * read within the settle after the return ends nothing; a wall-clock change loses no return (the monotonic clock); a
 * second leave after a return holds. The round 120 cases now use that clock and wait out the settle (Codex 2, 3). Opus 1:
 * a return ends the leave only once the seat is heard from again, so a seat left by a closed tab and swept later is no
 * stop; the return cases now give the heard-from times a running seat has.
 * Test change (round 122): the read now lists only a press of Stop (the server records it), never a seat that ended any
 * other way. The stopping cases are written in reads the server can produce: a leave, a sweep or a failed microphone is
 * absent from stoppedIds, and an id in stoppedIds is a Stop. A Stop now counts at once (no grace) for anyone seen in the
 * call while this person recorded. The cases that taught the client to tell a leave from a Stop (rounds 115 to 121: away,
 * return, settle, heard-from) are replaced by their real-shaped versions below, each marked "round 122", and the cases that
 * waited out the grace no longer advance timers. Added: a StrictMode replay keeps a waiting Stop (Codex 4, GLM 7); a join
 * still in flight when the call ends names nobody (GLM 4).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { generateMessageId } from '@lingui/message-utils/generateMessageId';
import { i18n } from '@/i18n/i18n';
import { useAutoTranscribe, useAutoJoinedBy, _resetAutoTranscribeForTesting, forgetCallStint, claimCallState, startFailureMessage, reportStartFailure, type AutoTranscribeInput, type CallPerson } from '@/app/contexts/call-auto-transcribe';
import type { ChatLiveTranscription } from '@/app/data/chat-live-transcription';

const CREATED = '2026-11-27T10:00:00.000Z';
const live = (over: Partial<ChatLiveTranscription> = {}): ChatLiveTranscription => ({
  roomId: 'room-1', roomCode: 'ABC', starterName: 'Starter', recordingCount: 1, iAmRecording: false,
  recordingIds: ['a'], stoppedIds: [], roomCreatedAt: CREATED, ...over,
});
const person = (id: string): CallPerson => ({ id, name: id === 'a' ? 'Ada' : id.toUpperCase() });
const call = (...ids: string[]) => ['me', ...ids].map(person);

// `strict`: rendered in StrictMode, which runs each effect, its cleanup and the effect again on mount (round 122, Codex 4).
function setup(initial: Partial<AutoTranscribeInput>, { strict = false } = {}) {
  const start = vi.fn(async () => true);
  const stop = vi.fn();
  const base: AutoTranscribeInput = {
    inCall: true, live: null, people: call('a'), me: 'me', myRoomId: null, recordingElsewhere: false, micLost: false,
    muted: false, starting: false, start, stop,
  };
  const hook = renderHook((p: Partial<AutoTranscribeInput>) => {
    useAutoTranscribe({ ...base, ...p });
    return useAutoJoinedBy('room-1');
  }, { initialProps: initial, reactStrictMode: strict });   // a StrictMode wrapper does not replay effects here; this does
  return { ...hook, start, stop };
}

let visibility: DocumentVisibilityState = 'visible';
beforeEach(() => {
  _resetAutoTranscribeForTesting();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});
afterEach(() => vi.restoreAllMocks());
const show = () => act(() => {
  visibility = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
});

describe('P1711 joining a call transcript automatically', () => {
  it('joins when someone in the call starts, and names them as the call does', async () => {
    const { result, start } = setup({ live: live() });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
    // exactly the room it saw, never a new one, with the room's own start (round 117, Codex 6)
    expect(start).toHaveBeenCalledWith({ roomId: 'room-1', roomCode: 'ABC', createdAt: CREATED });
    expect(result.current).toBe('Ada');
  });

  it('a join that throws is caught, and names nobody', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const start = vi.fn(async () => { throw new Error('boom'); });
    const { result } = setup({ live: live(), start });
    await act(async () => {});
    expect(result.current).toBeNull();
    expect(error).toHaveBeenCalled();
  });

  it('does not join outside a call', async () => {
    const { start } = setup({ inCall: false, live: live() });
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
  });

  it('joins a room once: after this person stops, it does not rejoin', async () => {
    const { rerender, start } = setup({ live: live() });
    await act(async () => {});
    rerender({ live: live({ iAmRecording: true, recordingIds: ['a', 'me'] }), myRoomId: 'room-1' });
    rerender({ live: live({ stoppedIds: ['me'] }), myRoomId: null });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
  });

  // Added (round 123, Gemini 1): the starter's name is for the seat the automatic join made. After the call ends, or after
  // this person's seat in that room ends, a later join by hand outside the call is theirs and names nobody.
  it('round 123 (Gemini 1): the starter is not named on a join by hand after the call ends', async () => {
    const { result, rerender, unmount } = setup({ live: live() });
    await act(async () => {});
    rerender({ live: live({ iAmRecording: true, recordingIds: ['a', 'me'] }), myRoomId: 'room-1' });
    expect(result.current).toBe('Ada');
    // The call's end, in its real order: the part unmounts (CallAutoTranscribe renders nothing without a call) and the call
    // forgets its stint, so the part's own room-change step never runs.
    unmount();
    act(() => forgetCallStint());
    const later = setup({ inCall: false, live: live({ iAmRecording: true, recordingIds: ['a', 'me'] }), myRoomId: 'room-1' });   // by hand
    expect(later.result.current).toBeNull();
  });

  it('round 123 (Gemini 1): the starter is not named once this person\'s own seat in that room ends', async () => {
    const { result, rerender } = setup({ live: live() });
    await act(async () => {});
    rerender({ live: live({ iAmRecording: true, recordingIds: ['a', 'me'] }), myRoomId: 'room-1' });
    expect(result.current).toBe('Ada');
    rerender({ live: live({ stoppedIds: ['me'] }), myRoomId: null });   // this person pressed Stop in the call
    expect(result.current).toBeNull();
  });

  it('a failed join names nobody', async () => {
    const start = vi.fn(async () => false);
    const { result } = setup({ live: live(), start });
    await act(async () => {});
    expect(result.current).toBeNull();
  });

  it('does not join while recording somewhere else, which the join would end (review round 116, Codex 3)', async () => {
    const { start } = setup({ live: live(), recordingElsewhere: true });
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
  });

  it('the person who started it is not named', async () => {
    const { result, start } = setup({ live: live({ iAmRecording: true, recordingIds: ['me'] }), myRoomId: 'room-1' });
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it('round 117 (Codex 3, Opus 3): does not join a recording by a chat member who is not in the call', async () => {
    const { start } = setup({ live: live({ recordingIds: ['x'] }) });
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
  });

  it('round 117 (Codex 1): a read that arrives in a hidden tab starts nothing until the tab is shown', async () => {
    visibility = 'hidden';
    const { start } = setup({ live: live() });
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
    show();
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('round 117 (Opus 2): does not join while the call has lost this person\'s microphone', async () => {
    const { start } = setup({ live: live(), micLost: true });
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
  });

  // Added (round 126, Opus M1): a sign-out remounts the part that watches for the call's end, so the call was never
  // forgotten and the next call on that tab did not rejoin a room still recording.
  it('round 126 (Opus M1): a sign-out forgets the call, so the next call joins the room again', async () => {
    act(() => claimCallState('me'));
    const { rerender, start } = setup({ live: live() });
    await act(async () => {});
    rerender({ inCall: false, live: live() });
    act(() => claimCallState(null));   // signed out; the call's end was not seen
    act(() => claimCallState('me'));   // signed in again
    rerender({ inCall: true, live: live() });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('round 127 (Codex 1): a Stop read while the automatic join is still opening its seat stops this person', async () => {
    const { rerender, start, stop } = setup({ people: call('a', 'b'), live: live({ recordingIds: ['a', 'b'] }) });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
    // b presses Stop and leaves before this person's seat opens; the read showing it comes first.
    rerender({ people: call('a'), live: live({ recordingIds: ['a'], stoppedIds: ['b'] }) });
    rerender({ people: call('a'), myRoomId: 'room-1', live: live({ iAmRecording: true, recordingIds: ['me', 'a'], stoppedIds: ['b'] }) });
    await act(async () => {});
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('round 127 (Codex 1, control): a Stop already listed when the automatic join began is old', async () => {
    const { rerender, start, stop } = setup({ people: call('a', 'b'), live: live({ recordingIds: ['a'], stoppedIds: ['b'] }) });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
    rerender({ people: call('a', 'b'), myRoomId: 'room-1', live: live({ iAmRecording: true, recordingIds: ['me', 'a'], stoppedIds: ['b'] }) });
    await act(async () => {});
    expect(stop).not.toHaveBeenCalled();
  });

  it('round 127 (Gemini 3): recording since before the call, a Stop in Part 2 before its first read stops this person', async () => {
    const people = call('a', 'b');
    const p1 = live({ iAmRecording: true, recordingIds: ['me', 'a', 'b'] });
    const { rerender, stop } = setup({ people, myRoomId: 'room-1', live: p1 });
    rerender({ people, myRoomId: 'room-2', live: p1 });   // rolled; the read still names Part 1
    rerender({ people, myRoomId: 'room-2', live: live({ roomId: 'room-2', iAmRecording: true, recordingIds: ['me', 'a'], stoppedIds: ['b'] }) });
    await act(async () => {});
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('round 127 (Gemini 3, control): recording since before the call, an old Stop on the first read is still old', async () => {
    const { stop } = setup({ people: call('a', 'b'), myRoomId: 'room-1', live: live({ iAmRecording: true, recordingIds: ['me', 'a'], stoppedIds: ['b'] }) });
    await act(async () => {});
    expect(stop).not.toHaveBeenCalled();
  });

  it('round 126 (Opus M1, control): the same account seen again forgets nothing', async () => {
    act(() => claimCallState('me'));
    const { rerender, start } = setup({ live: live() });
    await act(async () => {});
    rerender({ inCall: false, live: live() });   // the call's end was not seen, as above
    act(() => claimCallState('me'));             // the same account, a render later: nothing to forget
    rerender({ inCall: true, live: live() });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('round 118 (Opus 4): does not join while this person records in the room from another device', async () => {
    const { start } = setup({ live: live({ iAmRecording: true }) });
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
  });

  it('round 118 (Opus 1): once the call has ended, the next call joins the same room again', async () => {
    const { rerender, start } = setup({ live: live() });
    await act(async () => {});
    rerender({ inCall: false, live: live() });   // End pressed by mistake; the call stops this person's transcript
    act(() => forgetCallStint());
    rerender({ inCall: true, live: live() });    // back in the call, the transcript still running
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('round 118 (Codex 3): does not join while this person has muted the call, and joins once they unmute', async () => {
    const { rerender, start } = setup({ live: live(), muted: true });
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
    rerender({ live: live(), muted: false });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('round 118 (Gemini 5): a tile with no name yet gives way to the name the read has', async () => {
    const { result } = setup({ live: live({ starterName: 'Ada from the read' }), people: [person('me'), { id: 'a', name: '' }] });
    await act(async () => {});
    expect(result.current).toBe('Ada from the read');
  });

  // Added (round 119, GLM 3): the read's name is the earliest recorder's, who may be a chat member outside the call.
  it('round 119 (GLM 3): a tile with no name does not borrow the name of an earlier recorder outside the call', async () => {
    const { result, start } = setup({ live: live({ starterName: 'Outsider', recordingIds: ['x', 'a'] }), people: [person('me'), { id: 'a', name: '' }] });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
    expect(result.current).toBe('Someone');
    // P1945: the word is made when it is shown, so it follows a language change.
    try {
      act(() => i18n.loadAndActivate({ locale: 'de', messages: { [generateMessageId('Someone')]: ['Jemand'] } }));
      expect(result.current).toBe('Jemand');
    } finally {
      act(() => i18n.loadAndActivate({ locale: 'en', messages: {} }));
    }
  });

  // Added (round 119, GLM 2): the `starting` guard had no case.
  it('round 119 (GLM 2): no join while a start is underway, then a join once it is not', async () => {
    const { rerender, start } = setup({ live: live(), starting: true });
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
    rerender({ live: live(), starting: false });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
  });

  // Added (round 119, GLM 1): the failure notice had no case for any of its branches.
  it('round 119 (GLM 1): a failed automatic join is told only when the microphone would not open; a pressed start always is', () => {
    expect(startFailureMessage(true, 'microphone')).toMatch(/microphone could not be opened/);
    expect(startFailureMessage(true, 'join')).toBeNull();
    expect(startFailureMessage(true, undefined)).toBeNull();
    expect(startFailureMessage(false, 'join')).toMatch(/Could not start transcribing/);
    expect(startFailureMessage(false, 'microphone')).toMatch(/microphone could not be opened/);
    // P1924: the recording bar did not download; the microphone is not to blame, and it is told like a microphone failure.
    for (const auto of [true, false]) expect(startFailureMessage(auto, 'connection')).toBe('Could not start transcribing. Check your connection and try again.');
  });

  // Added (round 120, Codex 2): reconnecting, the people are those from before, so a departed recorder's tile cannot start
  // this person's microphone.
  it('round 120 (Codex 2): no join while this device reconnects, then a join once it is back', async () => {
    const { rerender, start } = setup({ live: live(), reconnecting: true });
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
    rerender({ live: live(), reconnecting: false });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
  });

  // Added (round 120, Codex 5, GLM 2 and 3): both of the chat's start failure paths call this; a quiet join is logged.
  it('round 120 (Codex 5): a failed start is shown or logged, the thrown case included', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const shown = vi.fn();
    reportStartFailure(true, undefined, shown);
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('did not start'), 'the start failed');
    reportStartFailure(true, 'join', shown);
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('did not start'), 'join');
    expect(shown).not.toHaveBeenCalled();
    reportStartFailure(true, 'microphone', shown);
    expect(shown).toHaveBeenLastCalledWith(expect.stringMatching(/microphone could not be opened/));
    reportStartFailure(false, undefined, shown);
    expect(shown).toHaveBeenLastCalledWith(expect.stringMatching(/Could not start transcribing/));
    expect(warn).toHaveBeenCalledTimes(2);
  });

  // Added (round 119, Codex 7): the wrapper test proves when the stint is forgotten; this proves what a remount keeps.
  it('round 119 (Codex 7): a Stop holds when the part remounts mid-call, and the next call joins again', async () => {
    const first = setup({ live: live() });
    await act(async () => {});
    expect(first.start).toHaveBeenCalledTimes(1);
    first.unmount();                                // the part remounts mid-call: nothing forgets the stint
    const again = setup({ live: live() });          // this person pressed Stop; the room is still live
    await act(async () => {});
    expect(again.start).not.toHaveBeenCalled();
    again.unmount();
    forgetCallStint();                              // the call ended
    const next = setup({ live: live() });
    await act(async () => {});
    expect(next.start).toHaveBeenCalledTimes(1);
  });

  it('round 117 (Opus 1): a Stop right after starting is not undone by the next read', async () => {
    // This person started (no read since), then stopped; the next read shows the room another joined, still recording.
    const { rerender, start } = setup({ live: null, myRoomId: 'room-1' });
    rerender({ live: null, myRoomId: null });
    rerender({ live: live({ recordingIds: ['a'], stoppedIds: ['me'] }), myRoomId: null });
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
  });

  // Added (round 122, GLM 4): the join's start resolves only after the call ended; the next call's bar must not name anyone.
  it('round 122 (GLM 4): a join still in flight when the call ends names nobody', async () => {
    let finish: (ok: boolean) => void = () => {};
    const start = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    const { result, rerender } = setup({ live: live(), start });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
    rerender({ inCall: false, live: live(), start });
    act(() => forgetCallStint());                  // the call ended while the join was still starting
    await act(async () => { finish(true); });
    expect(result.current).toBeNull();
  });
});

describe('P1711 stopping for everyone', () => {
  // This person recording in the room; `stoppedIds` pressed Stop in it; `ids` are the others in the call.
  const mine = (stoppedIds: string[], ids = ['a']) => ({
    people: call(...ids), myRoomId: 'room-1', live: live({ iAmRecording: true, recordingIds: ['me'], stoppedIds }),
  });
  // This person and `recordingIds` recording in the room, `stoppedIds` pressed Stop, `ids` the others in the call.
  const seats = (recordingIds: string[], stoppedIds: string[], ids: string[]) => ({
    people: call(...ids), myRoomId: 'room-1', live: live({ iAmRecording: true, recordingIds: ['me', ...recordingIds], stoppedIds }),
  });

  // Changed (round 122): a Stop counts at once; the grace only told a leave from a Stop, which the server now does.
  it('stops this person once someone recording with them has pressed Stop', () => {
    const { rerender, stop } = setup(mine([]));
    expect(stop).not.toHaveBeenCalled();
    rerender(mine(['a']));
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('a joiner who stops before the starter\'s next read still stops the starter (review round 116, Codex 1)', () => {
    // Both reads show only this person recording; only the list of who stopped shows the joiner came and went.
    const { rerender, stop } = setup(mine([], ['b']));
    rerender(mine(['b'], ['b']));
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('with three recording, one stopping stops the others', () => {
    const { rerender, stop } = setup(mine([], ['a', 'b']));
    rerender(mine(['b'], ['a', 'b']));
    expect(stop).toHaveBeenCalledTimes(1);
    rerender(mine(['b'], ['a', 'b']));   // the same read again stops nothing more
    expect(stop).toHaveBeenCalledTimes(1);
  });

  // Changed (round 122): someone leaving the call ends their seat without a Stop, so the read does not list them; this was
  // "someone leaving the call is not a stop, even when the read catches it after they left", with a listed seat.
  it('round 122: someone leaving the call is not a stop: their seat ends, and the read lists no Stop', () => {
    const { rerender, stop } = setup(seats(['b'], [], ['a', 'b']));
    rerender(seats(['b'], [], ['a']));   // b left the call, read not yet in
    rerender(seats([], [], ['a']));      // the read: b's seat ended, not by a Stop
    expect(stop).not.toHaveBeenCalled();
  });

  // Changed (round 122): was "not a stop when the call shows the leave just after the read" (round 115, GLM 1). A Stop
  // pressed just before leaving is a Stop, so it now stops (round 122, GLM 3: a Stop swallowed by its owner's tile going).
  it('round 122 (GLM 3): someone who presses Stop and then leaves the call still stops it', () => {
    const { rerender, stop } = setup(seats(['b'], [], ['a', 'b']));
    rerender(seats([], [], ['a']));      // b pressed Stop, then End call, before the next read
    rerender(seats([], ['b'], ['a']));   // the read lists b's Stop, b no longer in the call
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('a stop in the same read as a leave still stops (review round 115, Gemini 5)', () => {
    const { rerender, stop } = setup(mine([], ['a', 'b', 'c']));
    rerender(mine([], ['a', 'c']));     // b left the call (its seat is not listed)
    rerender(mine(['c'], ['a', 'c']));  // and c pressed Stop
    expect(stop).toHaveBeenCalledTimes(1);
  });

  // Changed (round 122): was "someone rejoining during the grace takes the waiting stop back" (round 116, Gemini 5); there
  // is no grace. What remains of it: someone who rejoined leaves the list, so their later Stop is new again.
  it('round 122 (Gemini 5, round 116): a Stop that did not count, then a rejoin, then a Stop again, counts', () => {
    const { rerender, stop } = setup(seats([], [], ['a']));
    rerender(seats([], ['x'], ['a']));             // x, outside the call, pressed Stop: not counted
    rerender(seats(['x'], [], ['a', 'x']));        // x joins the call and the transcript again
    rerender(seats([], ['x'], ['a', 'x']));        // and presses Stop, in the call this time
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('a joiner whose next read already shows the starter stopped still stops (found by the calls e2e)', async () => {
    const { rerender, stop } = setup({ live: live() });
    await act(async () => {});   // joined, counted from the read that led to the join
    rerender(mine(['a']));       // its first read as a recorder: the starter has gone
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('a stop that came while the part was unmounted is still seen when it mounts again', () => {
    const first = setup(mine([]));
    first.unmount();
    const again = setup(mine(['a']));
    expect(again.stop).toHaveBeenCalledTimes(1);
  });

  // Changed (round 122): was "a stop still waiting out its grace when the part goes sends nothing"; a Stop now waits only
  // while the tab is hidden, and the part going cancels that wait (the call's end stops this person already).
  it('round 122 (GLM 3, round 116): a Stop waiting on a hidden tab when the part goes sends nothing, then or later', () => {
    const { rerender, unmount, stop } = setup(mine([]));
    visibility = 'hidden';
    rerender(mine(['a']));
    unmount();
    act(() => forgetCallStint());   // the call's end, which unmounts the part
    show();
    expect(stop).not.toHaveBeenCalled();
  });

  it('a stop seen while the tab is hidden waits until the tab is shown (review round 116, Codex 5)', () => {
    const { rerender, stop } = setup(mine([]));
    visibility = 'hidden';
    rerender(mine(['a']));
    expect(stop).not.toHaveBeenCalled();
    show();
    expect(stop).toHaveBeenCalledTimes(1);
    show();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  // Added (round 122, Codex 4, GLM 7): StrictMode runs the mount effect, its cleanup, then the effect again. The cleanup
  // used to throw away the waiting Stop, and the second run no longer saw it as new.
  it('round 122 (Codex 4): a Stop waiting on a hidden tab survives a StrictMode replay', () => {
    const first = setup(mine([]));
    first.unmount();                                     // the part remounts; b's Stop came meanwhile
    visibility = 'hidden';
    const again = setup(mine(['a']), { strict: true });
    expect(again.stop).not.toHaveBeenCalled();
    show();
    expect(again.stop).toHaveBeenCalledTimes(1);
  });

  // Control for the case above (round 122): the replay on a shown tab stops once, not twice.
  it('round 122 (Codex 4 control): a StrictMode replay on a shown tab stops once', () => {
    const first = setup(mine([]));
    first.unmount();
    const again = setup(mine(['a']), { strict: true });
    expect(again.stop).toHaveBeenCalledTimes(1);
  });

  it('a person recording alone, never joined by anyone, keeps recording', () => {
    const { rerender, stop } = setup(mine([]));
    rerender(mine([]));
    expect(stop).not.toHaveBeenCalled();
  });

  it('outside a call, others stopping does not stop this person', () => {
    const { rerender, stop } = setup({ ...mine([]), inCall: false });
    rerender({ ...mine(['a']), inCall: false });
    expect(stop).not.toHaveBeenCalled();
  });

  // Changed (round 122): was "during the grace"; a Stop now waits only on a hidden tab.
  it('this person stopping on their own while a Stop waits is not stopped again', () => {
    const { rerender, stop } = setup(mine([]));
    visibility = 'hidden';
    rerender(mine(['a']));
    rerender({ ...mine(['a', 'me']), myRoomId: null, live: live({ recordingIds: ['b'], stoppedIds: ['a', 'me'] }) });
    show();
    expect(stop).not.toHaveBeenCalled();
  });

  // Added (round 122): the waiting Stop is forgotten with the room, so joining the same room again by hand later does not
  // fire it then.
  it('round 122: a Stop waiting when this person stops by hand does not fire once they rejoin that room', () => {
    const { rerender, stop } = setup(mine([], ['a', 'b']));
    visibility = 'hidden';
    rerender(mine(['b'], ['a', 'b']));                                                     // b's Stop waits (hidden tab)
    rerender({ people: call('a', 'b'), myRoomId: null, live: live({ recordingIds: ['a'], stoppedIds: ['b', 'me'] }) });
    rerender({ people: call('a', 'b'), myRoomId: 'room-1', live: live({ iAmRecording: true, recordingIds: ['a', 'me'], stoppedIds: ['b'] }) });
    show();
    expect(stop).not.toHaveBeenCalled();
  });

  it('after this person stops, the others still recording for a moment do not bring them back in', async () => {
    const { rerender, start } = setup(mine([]));
    rerender({ myRoomId: null, live: live({ recordingIds: ['a'], stoppedIds: ['me'] }) });
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
  });

  it('round 117 (Gemini 2, Opus 4): a joiner who stopped before the starter\'s first read as a recorder still stops the starter', () => {
    // The starter's last read before starting showed nobody; the starter's first read as a recorder already shows b stopped.
    const { rerender, stop } = setup({ live: null, people: call('b') });
    rerender({ live: null, people: call('b'), myRoomId: 'room-1' });   // started; no read since
    rerender(mine(['b'], ['b']));
    expect(stop).toHaveBeenCalledTimes(1);
  });

  // Changed (round 122): was round 117 (Opus 5), with the swept seat listed as stopped. The server's sweep is no Stop, so
  // the read never lists it; round 121 (Opus 1, b back in the call before the sweep) is the same read.
  it('round 122 (Opus 5, round 121 Opus 1): a seat the server sweeps after a closed tab is no stop, b back or not', () => {
    const { rerender, stop } = setup(seats(['b'], [], ['a', 'b']));
    rerender(seats(['b'], [], ['a']));      // b's tab closed: gone from the call, the seat still open
    rerender(seats(['b'], [], ['a', 'b'])); // b calls back from a new tab
    rerender(seats([], [], ['a', 'b']));    // minutes later the server ends b's old seat
    expect(stop).not.toHaveBeenCalled();
  });

  it('round 117 (Codex 3): a chat member outside the call stopping does not stop the call', () => {
    const { rerender, stop } = setup(mine([]));
    rerender(mine(['x']));
    expect(stop).not.toHaveBeenCalled();
  });

  it('round 118 (Codex 2): a stop made outside the call does not count when that person joins the call afterwards', () => {
    const { rerender, stop } = setup(mine([]));
    rerender(mine(['x']));             // x stopped while outside the call
    rerender(mine(['x'], ['a', 'x'])); // and joined the call a moment later
    expect(stop).not.toHaveBeenCalled();
  });

  // Changed (round 122): was round 119 (Opus 2), where the tiles going had to be told from a leave. A Stop by someone seen
  // in the call counts, the reconnect included; the control (tiles going while connected) is now the same Stop.
  it('round 122 (Opus 2, round 119): a Stop pressed while this device reconnects counts at once', () => {
    const { rerender, stop } = setup(seats(['b'], [], ['b']));
    rerender({ ...seats(['b'], [], []), reconnecting: true });   // every remote tile gone while reconnecting
    rerender({ ...seats([], ['b'], []), reconnecting: true });   // b presses Stop
    expect(stop).toHaveBeenCalledTimes(1);
  });

  // Changed (round 122): was round 120 (Codex 1), where b leaving during a reconnect was told apart by waiting. b's leave
  // is not listed, so nothing stops, reconnect or not.
  it('round 122 (Codex 1, round 120): someone who leaves while this device reconnects is not a stop', () => {
    const { rerender, stop } = setup(seats(['b'], [], ['b']));
    rerender({ ...seats(['b'], [], []), reconnecting: true });
    rerender({ ...seats([], [], []), reconnecting: true });       // b's seat ended with b's leave
    rerender(seats([], [], []));
    expect(stop).not.toHaveBeenCalled();
  });

  // Changed (round 122): replaces round 120 (Opus 1) and round 121 (Codex 3): a blip keeps b's seat; b's later Stop counts
  // with no read needed to end a leave.
  it('round 122 (Opus 1, round 120): back from a blip, a later Stop counts', () => {
    const { rerender, stop } = setup(seats(['b'], [], ['b']));
    rerender(seats(['b'], [], []));                       // b's tile drops (a blip); b's seat runs on
    rerender(seats(['b'], [], ['b']));                    // b's tile is back
    rerender(seats([], ['b'], ['b']));                    // minutes later b presses Stop
    expect(stop).toHaveBeenCalledTimes(1);
  });

  // Added (round 123, Opus 1): c's Stop stops this person; they press Transcribe again before the next read (up to 15 s),
  // rejoining the room a still records in. The Stop already acted on must not stop them a second time, while a new Stop
  // after the restart still does.
  async function cStopsEveryone(strict = false) {
    const people = call('a', 'c');
    const s = setup({ live: live(), people }, { strict });
    await act(async () => {});
    s.rerender({ people, live: live({ iAmRecording: true, recordingIds: ['a', 'me', 'c'] }), myRoomId: 'room-1' });
    s.rerender({ people, live: live({ iAmRecording: true, recordingIds: ['a', 'me'], stoppedIds: ['c'] }), myRoomId: 'room-1' });
    expect(s.stop).toHaveBeenCalledTimes(1);
    const at = (over: Partial<ChatLiveTranscription>, myRoomId: string | null) => s.rerender({ people, live: live(over), myRoomId });
    return { ...s, at };
  }
  const stale = { iAmRecording: true, recordingIds: ['a', 'me'], stoppedIds: ['c'] };

  it('round 123 (Opus 1): a restart by hand before the next read is not undone by the Stop already acted on', async () => {
    const s = await cStopsEveryone();
    s.at(stale, null);          // the capture ends; no new read yet
    s.at(stale, 'room-1');      // Transcribe pressed again: a's device has not polled, so room-1 is still open
    await act(async () => {});
    expect(s.stop).toHaveBeenCalledTimes(1);
    s.at(stale, 'room-1');      // the first read after the restart still lists c, who has not rejoined
    await act(async () => {});
    expect(s.stop).toHaveBeenCalledTimes(1);
  });

  it('round 123 (Opus 1): the same under StrictMode', async () => {
    const s = await cStopsEveryone(true);
    s.at(stale, null);
    s.at(stale, 'room-1');
    await act(async () => {});
    expect(s.stop).toHaveBeenCalledTimes(1);
  });

  it('round 123 (Opus 1, control): after the restart, a Stop by someone else in the call still stops this person', async () => {
    const s = await cStopsEveryone();
    s.at(stale, null);
    s.at(stale, 'room-1');
    s.at({ iAmRecording: true, recordingIds: ['me'], stoppedIds: ['a', 'c'] }, 'room-1');   // a pressed Stop
    await act(async () => {});
    expect(s.stop).toHaveBeenCalledTimes(2);
  });

  // The call's end also drops what was remembered; that is housekeeping, not behaviour: a Stop counts again only after its
  // owner rejoined, and the read that shows the rejoin takes them off the list either way (mutant checked, round 123).
  it('round 123 (Opus 1, control): in the next call, a new Stop by the same person still stops this one', async () => {
    const s = await cStopsEveryone();
    s.at(stale, null);
    act(() => forgetCallStint());   // the call ends; a later call is joined to the same room again
    s.at({ iAmRecording: false, recordingIds: ['a'], stoppedIds: [] }, null);
    s.at({ iAmRecording: true, recordingIds: ['a', 'me'], stoppedIds: [] }, 'room-1');
    s.at({ iAmRecording: true, recordingIds: ['a', 'me'], stoppedIds: ['c'] }, 'room-1');   // c, back in this call, stops again
    await act(async () => {});
    expect(s.stop).toHaveBeenCalledTimes(2);
  });

  // Added (round 122, Codex 2; B4): b presses End, calls back, is joined to the transcript again (a new seat), and presses
  // Stop at the next read. Every read here is shaped as the server makes it; round 121's rules lost this Stop.
  it('round 122 (Codex 2): End, call back, joined again, then Stop: the Stop counts', () => {
    const { rerender, stop } = setup(seats(['b'], [], ['b']));
    rerender(seats(['b'], [], []));             // b presses End: tile goes
    rerender(seats([], [], []));                // the read: b's seat ended (not a Stop)
    rerender(seats([], [], ['b']));             // b calls back
    rerender(seats(['b'], [], ['b']));          // b's device joins the transcript again
    rerender(seats([], ['b'], ['b']));          // and b presses Stop
    expect(stop).toHaveBeenCalledTimes(1);
  });

  // Added (round 122, Codex 3, GLM 1): this person began recording after b had left; b's old seat ends later. No away
  // state could cover a person this device never saw recording; the read simply does not list it.
  it('round 122 (Codex 3, GLM 1): a seat that ends after this person began recording, with no Stop, is no stop', () => {
    const { rerender, stop } = setup({ live: live({ recordingIds: ['b'] }), people: call('a') });   // b already gone
    rerender(seats(['b'], [], ['a']));          // this person records now; b's dead seat still listed
    rerender(seats([], [], ['a']));             // swept
    expect(stop).not.toHaveBeenCalled();
  });

  // Added (round 122, Codex 1): an automatic join whose microphone would not open ends its seat; that is no Stop.
  it('round 122 (Codex 1): someone whose microphone would not open is not listed, and stops nobody', () => {
    const { rerender, stop } = setup(seats([], [], ['a', 'b']));
    rerender(seats(['b'], [], ['a', 'b']));     // b joined
    rerender(seats([], [], ['a', 'b']));        // b's microphone failed: the seat ended
    expect(stop).not.toHaveBeenCalled();
  });

  it('round 118 (Opus 1): someone who left the call and came back is not a stop, and their later Stop counts', () => {
    const { rerender, stop } = setup(seats(['b'], [], ['a', 'b']));
    rerender(seats(['b'], [], ['a']));          // b pressed End by mistake (the call ends their transcript)
    rerender(seats(['b'], [], ['a', 'b']));     // and is back before the next read
    rerender(seats([], [], ['a', 'b']));        // which shows their seat ended (changed, round 122: not listed as a Stop)
    expect(stop).not.toHaveBeenCalled();
    rerender(seats(['b'], [], ['a', 'b']));     // b is back in the transcript
    rerender(seats([], ['b'], ['a', 'b']));     // and presses Stop
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('round 118 (Opus 4): this person\'s own Stop in the list is not someone else\'s stop', () => {
    const { rerender, stop } = setup(mine([]));
    rerender(mine(['me']));
    expect(stop).not.toHaveBeenCalled();
  });

  it('round 118 (Opus 4): recording since before the call, a stop made before it does not count', () => {
    const { stop } = setup(mine(['a']));
    expect(stop).not.toHaveBeenCalled();
  });

  it('round 118 (Opus 4): a person\'s stop in an earlier room does not hide their stop in this one', () => {
    const earlier = live({ roomId: 'room-0', recordingIds: [], stoppedIds: ['b'] });
    const { rerender, stop } = setup({ live: earlier, people: call('b') });
    rerender({ live: earlier, people: call('b'), myRoomId: 'room-1' });   // started a new room; no read of it yet
    rerender(mine(['b'], ['b']));
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('round 117 (Gemini 2): joining a room by hand does not count the stops that came before', () => {
    // An automatic join is held off (recording elsewhere), then this person joins by hand; b stopped before that.
    const { rerender, stop, start } = setup({ live: live({ recordingIds: ['a'], stoppedIds: ['b'] }), people: call('a', 'b'), recordingElsewhere: true });
    rerender({ ...mine(['b'], ['a', 'b']) });
    expect(start).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
  });

  // Added (round 122): this person stops, then joins the same room again by hand; the Stop that stopped them before is not
  // counted a second time.
  it('round 122: back in the same room by hand, an earlier Stop does not stop this person again', () => {
    const { rerender, stop } = setup(mine([], ['a', 'b']));
    rerender(mine(['b'], ['a', 'b']));                                                    // b's Stop stops this person
    expect(stop).toHaveBeenCalledTimes(1);
    rerender({ people: call('a', 'b'), myRoomId: null, live: live({ recordingIds: ['a'], stoppedIds: ['b', 'me'] }) });
    rerender({ people: call('a', 'b'), myRoomId: 'room-1', live: live({ iAmRecording: true, recordingIds: ['a', 'me'], stoppedIds: ['b'] }) });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  // Added (round 124, Codex 1): a Stop by someone in the call is on the list while the others' devices have not yet read
  // it (up to 15 s). Joining in that moment would leave this person recording alone once the others stop.
  // Test change (round 125, Opus 3): a Stop already listed on this device's first read in the call holds back nothing (it
  // may be from before the call), so the case now shows a's Stop happening during the call: this person is muted (no join
  // yet), sees a recording, then sees a's Stop, then unmutes. Its meaning is unchanged.
  it('round 124 (Codex 1): no join while a Stop by someone in the call is listed, and a join once they record again', async () => {
    const people = call('a', 'b');
    const { rerender, start } = setup({ people, muted: true, live: live({ recordingIds: ['b', 'a'] }) });
    rerender({ people, muted: true, live: live({ recordingIds: ['b'], stoppedIds: ['a'] }) });   // a pressed Stop
    rerender({ people, muted: false, live: live({ recordingIds: ['b'], stoppedIds: ['a'] }) });  // this person unmutes
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
    rerender({ people, live: live({ recordingIds: ['b', 'a'], stoppedIds: [] }) });   // a pressed Transcribe again
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
  });

  // Added (round 125, Codex 1, Opus 1): the stopper leaving the call lifted the hold, so someone unmuting then joined and
  // recorded alone once the others stopped.
  it('round 125 (Codex 1): the hold stays after the stopper leaves the call', async () => {
    const { rerender, start } = setup({ people: call('a', 'c'), muted: true, live: live({ recordingIds: ['a', 'c'] }) });
    rerender({ people: call('a', 'c'), muted: true, live: live({ recordingIds: ['a'], stoppedIds: ['c'] }) });   // c: Stop
    rerender({ people: call('a'), muted: true, live: live({ recordingIds: ['a'], stoppedIds: ['c'] }) });        // c leaves
    rerender({ people: call('a'), muted: false, live: live({ recordingIds: ['a'], stoppedIds: ['c'] }) });       // unmute
    await act(async () => {});
    expect(start).not.toHaveBeenCalled();
  });

  // Added (round 125, Opus 3, Gemini 1): c stopped only their own seat before the call (a kept recording), then joined the
  // call; that Stop was never one for everyone, and held back every automatic join for the room's life.
  it('round 125 (Opus 3): a Stop already listed when its owner is first seen in the call holds back nothing', async () => {
    const { start } = setup({ people: call('a', 'c'), live: live({ recordingIds: ['a'], stoppedIds: ['c'] }) });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('round 124 (Codex 1, control): a Stop by someone outside the call does not hold the join back', async () => {
    const { start } = setup({ people: call('b'), live: live({ recordingIds: ['b'], stoppedIds: ['x'] }) });
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
  });

  // Added (round 124, Opus 2): a Stop waiting for this hidden tab was dropped when the room rolled to Part 2, so this person
  // kept recording after a Stop for everyone. A wait is only set while the tab is hidden, so the move was not their own.
  it('round 124 (Opus 2): a Stop waiting in a hidden tab is acted on after the room rolls', async () => {
    const people = call('a', 'c');
    const { rerender, stop } = setup({ people, live: live({ iAmRecording: true, recordingIds: ['a', 'me', 'c'] }), myRoomId: 'room-1' });
    visibility = 'hidden';
    rerender({ people, myRoomId: 'room-1', live: live({ iAmRecording: true, recordingIds: ['a', 'me'], stoppedIds: ['c'] }) });
    expect(stop).not.toHaveBeenCalled();
    rerender({ people, myRoomId: 'room-2', live: live({ roomId: 'room-2', iAmRecording: true, recordingIds: ['a', 'me'] }) });
    expect(stop).not.toHaveBeenCalled();
    show();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('round 124 (Opus 2, control): a roll with no Stop waiting stops nothing', async () => {
    const people = call('a', 'c');
    const { rerender, stop } = setup({ people, live: live({ iAmRecording: true, recordingIds: ['a', 'me', 'c'] }), myRoomId: 'room-1' });
    visibility = 'hidden';
    rerender({ people, myRoomId: 'room-2', live: live({ roomId: 'room-2', iAmRecording: true, recordingIds: ['a', 'me', 'c'] }) });
    show();
    expect(stop).not.toHaveBeenCalled();
  });

  // Added (round 125, Codex 2): this person recorded since before the call (no earlier read without them), a Stop waited
  // for the hidden tab, and the room rolled while the read still named Part 1; the carry waited for a Part 2 read.
  it('round 125 (Codex 2): a carried Stop is acted on with no read of the new room', async () => {
    const people = call('a', 'c');
    const { rerender, stop } = setup({ people, live: live({ iAmRecording: true, recordingIds: ['a', 'me', 'c'] }), myRoomId: 'room-1' });
    visibility = 'hidden';
    const stopped = live({ iAmRecording: true, recordingIds: ['a', 'me'], stoppedIds: ['c'] });
    rerender({ people, myRoomId: 'room-1', live: stopped });
    rerender({ people, myRoomId: 'room-2', live: stopped });   // rolled; the read still names room-1
    expect(stop).not.toHaveBeenCalled();
    show();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  // Added (round 126, Codex 2): this person, muted, saw a and b recording; b pressed Stop and left; this person unmuted on a
  // read that did not show the Stop yet and joined. Their room's list of who was seen began after b left, so b's Stop never
  // counted and they recorded alone once a stopped.
  it('round 126 (Codex 2): a Stop by someone seen in the call before this person joined still stops them', async () => {
    const people = call('a', 'b');
    const { rerender, start, stop } = setup({ people, muted: true, live: live({ recordingIds: ['a', 'b'] }) });
    rerender({ people: call('a'), muted: false, live: live({ recordingIds: ['a', 'b'] }) });   // b left; the read is old
    await act(async () => {});
    expect(start).toHaveBeenCalledTimes(1);
    rerender({ people: call('a'), live: live({ iAmRecording: true, recordingIds: ['a', 'me'] }), myRoomId: 'room-1' });
    rerender({ people: call('a'), live: live({ iAmRecording: true, recordingIds: ['a', 'me'], stoppedIds: ['b'] }), myRoomId: 'room-1' });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  // Added (round 126, Codex 3): c's capture ended on b's Stop; b recorded again (a read while c was idle showed it); c
  // pressed Transcribe; b pressed Stop again. The first Stop was still remembered, so the second was taken for it.
  it('round 126 (Codex 3): a second Stop by someone who recorded again in between is acted on', async () => {
    const people = call('a', 'b');
    const mine = (stoppedIds: string[]) => live({ iAmRecording: true, recordingIds: stoppedIds.length ? ['me', 'a'] : ['me', 'a', 'b'], stoppedIds });
    const { rerender, stop } = setup({ people, myRoomId: 'room-1', live: mine([]) });
    rerender({ people, myRoomId: 'room-1', live: mine(['b']) });
    expect(stop).toHaveBeenCalledTimes(1);
    // Codex's order: the seat ends in the same render as a read that shows b recording again.
    rerender({ people, myRoomId: null, live: live({ recordingIds: ['a', 'b'], stoppedIds: [] }) });
    rerender({ people, myRoomId: 'room-1', live: mine(['b']) });   // by hand; b's second Stop is on the first read
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('round 126 (Codex 3, later read): the same, when the read showing b again comes after the seat ended', async () => {
    const people = call('a', 'b');
    const mine = (stoppedIds: string[]) => live({ iAmRecording: true, recordingIds: stoppedIds.length ? ['me', 'a'] : ['me', 'a', 'b'], stoppedIds });
    const { rerender, stop } = setup({ people, myRoomId: 'room-1', live: mine([]) });
    rerender({ people, myRoomId: 'room-1', live: mine(['b']) });
    rerender({ people, myRoomId: null, live: mine(['b']) });                                    // seat ended, no new read
    rerender({ people, myRoomId: null, live: live({ recordingIds: ['a', 'b'], stoppedIds: [] }) });   // b records again
    rerender({ people, myRoomId: 'room-1', live: mine(['b']) });
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('round 126 (Codex 3, control): a Stop still listed when this person starts again by hand stops nothing', async () => {
    const people = call('a', 'b');
    const { rerender, stop } = setup({ people, live: live({ iAmRecording: true, recordingIds: ['a', 'b', 'me'] }), myRoomId: 'room-1' });
    rerender({ people, myRoomId: 'room-1', live: live({ iAmRecording: true, recordingIds: ['a', 'me'], stoppedIds: ['b'] }) });
    rerender({ people, myRoomId: null, live: live({ recordingIds: ['a'], stoppedIds: ['b'] }) });
    rerender({ people, myRoomId: 'room-1', live: live({ iAmRecording: true, recordingIds: ['a', 'me'], stoppedIds: ['b'] }) });
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
