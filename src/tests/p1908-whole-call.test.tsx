/** P1908: transcription is one switch for the main room and every room, and a room's line in the chat opens its thread. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { peopleOfCall, recorderInCall, recorderName } from '@/app/contexts/who-transcribes';
import { whatBegins, type CallNow } from '@/app/components/calls/room/hidden-controls-model';
import { TranscriptRootContent } from '@/app/pages/chat/TranscriptRootContent';
import { sessionRootOf, type SessionRoot } from '@/app/data/session-thread-title';
import { readBreakout, type Breakout } from '@/lib/calls/breakout';
import type { ChatLiveTranscription } from '@/app/data/chat-live-transcription';
import type { ChatMessage } from '@/app/data/chat-service';
import { fakeBreakouts, fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('@/app/contexts/call-context', async (ia) => ({ ...(await ia<object>()), useRoomCall: h.call }));

const person = (over = {}) => ({ assigned: null, current: null, prompt: false, present: true, seat: 1, ...over });
const copy = readBreakout({
  session: 's1', rev: 1, open: true, host: 'host', rooms: [{ id: 'r1', name: 'Red', root: 'm1' }, { id: 'r2', name: 'Blue', root: 'm2' }],
  people: { me: person({ current: 'r1' }), far: person({ current: 'r2' }), gone: person({ current: 'r2', present: false }) },
}) as Breakout;
const TILES = [{ identity: 'me', name: 'Me' }, { identity: 'near', name: 'Near' }];
const live = (over: Partial<ChatLiveTranscription> = {}) => ({ roomId: 'x', recordingIds: ['far'], stoppedIds: [], starterName: 'Far Away', iAmRecording: false, ...over }) as ChatLiveTranscription;

afterEach(() => { cleanup(); h.call.mockReset(); });

describe('P1908 who is in the call', () => {
  it('this room, and everyone the server has in another one', () => {
    expect(peopleOfCall(TILES, { copy, open: true })).toEqual([{ id: 'me', name: 'Me' }, { id: 'near', name: 'Near' }, { id: 'far', name: '' }]);
    for (const none of [undefined, null, { copy, open: false }, { copy: null, open: false }]) expect(peopleOfCall(TILES, none)).toHaveLength(2);
  });
  it('a recorder in another room counts as in the call, and is named', () => {
    const people = peopleOfCall(TILES, { copy, open: true });
    expect(recorderInCall(live(), people, 'me')).toBe('far');
    expect(recorderName(live(), 'far', people)).toBe('Far Away');
    expect(recorderInCall(live(), peopleOfCall(TILES, null), 'me')).toBeUndefined(); // control: without the rooms, not here
    expect(recorderInCall(live({ recordingIds: ['gone', 'outsider'] }), people, 'me')).toBeUndefined();
  });
  it("a phone's hidden controls come back for a recorder in another room, and for a room's last seconds", () => {
    const now = (over: Partial<CallNow> = {}) => ({
      ctx: fakeCtx({ call: fakeCall({ tiles: TILES as never }), live: live(), breakouts: fakeBreakouts({ copy, open: true }) }), model: { mode: 'group' }, userId: 'me', roomEnding: false, ...over,
    }) as unknown as CallNow;
    expect(whatBegins(now(), null, [])).toEqual(['transcribes:far']);
    expect(whatBegins(now({ roomEnding: true }), null, [])).toContain('room-ending');
  });
});

describe("P1908 a room's line in the chat", () => {
  const OPENED = '2026-12-27T10:00:00Z';
  const row = (root: SessionRoot | null, onOpen = vi.fn()) => {
    render(<TranscriptRootContent root={root as SessionRoot} server={{ id: 'm1' } as ChatMessage} stat={undefined} authors={{}} viewerId="me" onThread={vi.fn()} onOpen={onOpen} />);
    return onOpen;
  };
  it('is the row a transcript has, opens with one press while empty, and marks the room you are in', () => {
    h.call.mockReturnValue(fakeCtx({ breakouts: fakeBreakouts({ copy, open: true, room: copy.rooms[0] ?? null }) }));
    const onOpen = row(sessionRootOf("'Red' · breakout room", 'breakout_room', OPENED));
    const el = screen.getByTestId('transcript-open');
    expect(el).toHaveTextContent(/^Redopened \d{1,2}[:.]\d{2}.*You are hereOpen thread$/);
    fireEvent.click(el);
    expect(onOpen).toHaveBeenCalledOnce();
  });
  it('is not marked in another room, after the call, or on a transcript', () => {
    for (const room of [copy.rooms[1], undefined]) {
      cleanup();
      h.call.mockReturnValue(room ? fakeCtx({ breakouts: fakeBreakouts({ room }) }) : null);
      row(sessionRootOf("'Red' · breakout room", 'breakout_room', OPENED));
      expect(screen.queryByTestId('thread-room-here')).toBeNull();
    }
    cleanup();
    row(sessionRootOf(`session|${OPENED}|1`, 'outside_rounds', OPENED));
    expect(screen.getByTestId('transcript-open')).toHaveTextContent(/^Transcript.*Open transcript$/);
  });
});
