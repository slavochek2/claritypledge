/**
 * @file use-fixture-events.ts
 * @description P1909: what happens during the gate fixture's call after it opened. A test sends
 * `window.dispatchEvent(new CustomEvent('fixture-call', { detail: {…} }))`; each detail is laid over the ones before.
 */
import { useEffect, useMemo, useState } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import { ROOM_CAPTURE_IDLE } from '@/app/contexts/room-capture-idle';
import type { RoomCaptureContextValue } from '@/app/contexts/room-capture-context';
import { checkPlanUsage } from '@/app/components/plans/plan-usage-warning';
import { useMeetingWaiting } from '@/app/pages/chat/meeting/meeting-waiting-store';
import { setHostCall } from '@/app/pages/chat/meeting/use-host-waiting';
import type { CallTile, UseCall } from '@/lib/calls/use-call';

export interface FixtureEvents {
  call?: Partial<UseCall>;
  /** By person: what changes on their tile. `gone`: they left. `camera: false`: their camera went off. */
  people?: Record<string, Partial<CallTile> & { gone?: boolean; camera?: boolean }>;
  /** The round's state from now on, in the fixture's own names (`?phase=`). */
  phase?: string;
  /** The finished round's result stays on the sheet. */
  over?: boolean;
  /** Who transcribes the call. */
  recordingIds?: string[];
  recording?: boolean;
  /** Your own capture: the transcribing mark, and what is wrong with it. */
  capture?: Partial<RoomCaptureContextValue>;
  /** The one-on-one's line after the other person left. */
  message?: string;
  /** So many unread messages, in place of `?unread=`. */
  unread?: number;
  incoming?: boolean;
  /** Reads the plan banner's state (the test answers the request). */
  plan?: boolean;
  /** Asks how much of the month's transcription is used (the test answers). */
  usage?: boolean;
  /** You host, and the test answers who waits. */
  waiting?: boolean;
  /** "Are you still there?" */
  stillThere?: boolean;
}

export function useFixtureEvents(): FixtureEvents {
  const [events, setEvents] = useState<FixtureEvents>({});
  useEffect(() => {
    const on = (e: Event) => setEvents((now) => ({ ...now, ...(e as CustomEvent<FixtureEvents>).detail }));
    window.addEventListener('fixture-call', on);
    return () => window.removeEventListener('fixture-call', on);
  }, []);
  return events;
}

export function useFixturePeople(tiles: CallTile[], people: FixtureEvents['people']): CallTile[] {
  return useMemo(() => {
    if (!people) return tiles;
    return tiles.filter((t) => !people[t.identity]?.gone).map((t) => {
      const change = people[t.identity];
      return change ? { ...t, ...change, video: change.camera === false ? null : t.video } : t;
    });
  }, [tiles, people]);
}

/** The call's context with what happened since. */
export function useFixtureHappenings(ctx: CallContextValue, events: FixtureEvents, viewerId: string): CallContextValue {
  const { call, recordingIds, recording, incoming, plan, usage, waiting } = events;
  useMeetingWaiting('conv-id-1', waiting === true);
  useEffect(() => {
    if (!waiting) return;
    setHostCall('conv-id-1');
    return () => setHostCall(null);
  }, [waiting]);
  useEffect(() => { if (usage) void checkPlanUsage('transcription', viewerId); }, [usage, viewerId]);
  return useMemo(() => ({
    ...ctx,
    call: { ...ctx.call, ...call },
    conversationId: plan ? 'conv-id-1' : ctx.conversationId,
    direct: { ...ctx.direct, incoming: incoming ? { callerName: 'Test Caller' } : null },
    live: recordingIds ? { roomId: 'room-id-1', roomCode: 'TESTCODE', starterName: 'Test Listener', recordingCount: recordingIds.length, iAmRecording: false, recordingIds, stoppedIds: [], roomCreatedAt: null } : ctx.live,
    recording: recording && ctx.recording ? { ...ctx.recording, snapshot: { ...ctx.recording.snapshot, live: { recordingId: 'recording-id-1' }, mine: { kind: 'cannot', reason: 'phone' } } } : ctx.recording,
  }) as unknown as CallContextValue, [ctx, call, recordingIds, recording, incoming, plan]);
}

/** Your own capture as the call screen reads it: idle, unless `on`, with `events` over it. */
export function useFixtureCapture(on: boolean, capture: FixtureEvents['capture']): RoomCaptureContextValue {
  return useMemo(() => ({ ...ROOM_CAPTURE_IDLE, ...(on ? { phase: 'capturing', barVisible: true } : {}), ...capture }) as RoomCaptureContextValue, [on, capture]);
}
