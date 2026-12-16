/**
 * @file use-call-recording.ts
 * @description P1799: the call provider's part in studio recording.
 *
 * `useRecordingUploads` runs one upload queue per signed-in person for as long as the provider lives (the provider is
 * remounted per person, so a different person signing in never uploads the previous person's segments). It starts at
 * once, so segments left by a closed tab resume uploading on the next visit (§6). During a call it reads the call's
 * uplink every 2 s for the queue's pacing (§5); otherwise the queue sends at full speed.
 *
 * `useCallRecording` runs this device's RecordingController while the person is in a call: it reads the call's recording
 * when the call connects, every 15 s while the page is visible, and at once when another device nudges over the call's
 * data channel (§1). Its controller is the call's recording tap, handed to useCall by the provider.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getLiveRecording, joinRecording, markPresent, recordingServerNow, reportFinish, RecordingSignError, signedInUserId, signSegmentUpload,
  startRecording, startSpan, stopRecording,
} from '@/app/data/call-recordings';
import { onRecordingNudge, sendRecordingNudge } from '@/lib/calls/call-signal';
import { lastingCpuLimit, readUplink } from '@/lib/calls/call-uplink';
import type { UseCall } from '@/lib/calls/use-call';
import { recordingDeviceId } from '@/lib/recording/device-id';
import { isPhoneOrTablet } from '@/lib/recording/device-kind';
import { pickRecorderFormat } from '@/lib/recording/recorder-format';
import { RecordingController, type RecorderLike, type RecordingApi, type RecordingSnapshot } from '@/lib/recording/recording-controller';
import type { RecordingTap } from '@/lib/recording/recording-tap';
import { recordingSegmentStore } from '@/lib/recording/segment-store';
import type { PacingInput } from '@/lib/recording/upload-pacing';
import { FinishLedger } from '@/lib/recording/finish-ledger';
import { RecordingUploader, SignRefusedError } from '@/lib/recording/uploader';
import { startVisiblePoll } from '@/lib/visible-poll';

/** How often the call's recording is re-read while the page is visible (the nudge is the fast path). */
export const RECORDING_POLL_MS = 15_000;
/** How often the call's uplink is read for the queue's pacing during a call. */
const UPLINK_POLL_MS = 2_000;

export interface UploadProgress {
  pendingBytes: number;
  pendingSegments: number;
  /** Some of it is only in this tab's memory, so closing the tab would lose it. */
  unsaved?: boolean;
}

export interface RecordingUploads {
  uploader: RecordingUploader | null;
  ledger: FinishLedger | null;
  progress: UploadProgress;
  /** What the queue paces by; the call hook writes it. */
  pacing: { current: PacingInput };
}

const AFTER_CALL: PacingInput = { phase: 'after-call' };

export function useRecordingUploads(account: string | null): RecordingUploads {
  const pacing = useRef<PacingInput>(AFTER_CALL);
  const [progress, setProgress] = useState<UploadProgress>({ pendingBytes: 0, pendingSegments: 0 });
  const [parts, setParts] = useState<{ uploader: RecordingUploader; ledger: FinishLedger } | null>(null);

  useEffect(() => {
    if (!account) return;
    const ledger = new FinishLedger(account);
    // Review r1 (Opus 7): while the account changes, this queue (still the old person's) would sign with the new person's
    // login, be told "not yours" and drop the old person's segments. It sends nothing as anyone else: it waits.
    const asAccount = async () => {
      if ((await signedInUserId()) !== account) throw new Error('signed in as someone else');
    };
    const uploader = new RecordingUploader({
      store: recordingSegmentStore(),
      userId: account,
      ledger,
      pacing: () => pacing.current,
      sign: async (m) => {
        await asAccount();
        try {
          const g = await signSegmentUpload({
            recordingId: m.recordingId, deviceId: m.deviceId, track: m.track, span: m.span, seq: m.seq, contentType: m.mime,
            arrivedServerMs: m.arrivedServerMs, bytes: m.bytes,
          });
          return { uploadUrl: g.uploadUrl };
        } catch (e) {
          if (e instanceof RecordingSignError && (e.kind === 'gone' || e.kind === 'exists' || e.kind === 'not_yours' || e.kind === 'bad_request')) {
            throw new SignRefusedError(e.kind);
          }
          throw e;
        }
      },
      put: async (url, body, contentRange, signal) => {
        const res = await fetch(url, { method: 'PUT', body, headers: { 'Content-Range': contentRange }, signal });
        return { status: res.status, range: res.headers.get('Range') };
      },
      reportFinish: async (recordingId, deviceId, spans) => {
        try {
          await asAccount();
          const r = await reportFinish(recordingId, deviceId, spans);
          if (r.ok) return 'ok';
          if (r.reason === 'invalid') return 'invalid'; // review r1: the server will never take this report
          return r.reason === 'gone' || r.reason === 'no_device' ? 'gone' : 'retry';
        } catch {
          return 'retry';
        }
      },
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      onProgress: (p) => {
        const unsaved = recordingSegmentStore().memoryBytes > 0;
        setProgress((prev) => (prev.pendingBytes === p.pendingBytes && prev.pendingSegments === p.pendingSegments && !!prev.unsaved === unsaved ? prev : { ...p, unsaved }));
      },
    });
    uploader.start();
    setParts({ uploader, ledger });
    return () => {
      uploader.stop();
      setParts(null);
    };
  }, [account]);

  return { uploader: parts?.uploader ?? null, ledger: parts?.ledger ?? null, progress, pacing };
}

const OFF: RecordingSnapshot = { live: null, mine: { kind: 'off' } };

const API: RecordingApi = {
  getLive: (c) => getLiveRecording(c),
  start: async (c) => {
    const r = await startRecording(c);
    return r.ok ? { ok: true, recordingId: r.recordingId } : r;
  },
  join: (rec, dev, label, container) => joinRecording(rec, dev, label, container),
  stop: (rec) => stopRecording(rec),
  present: (rec, onPhone) => markPresent(rec, onPhone),
  startSpan: (rec, dev, track, span, at) => startSpan(rec, dev, track, span, at),
  serverNowMs: () => recordingServerNow(),
};

export interface CallRecording {
  snapshot: RecordingSnapshot;
  /** This device can record (a laptop or desktop whose browser offers a format). */
  canRecord: boolean;
  onPhone: boolean;
  /** Spec Risks: segments are going to memory (no IndexedDB, or it is full), so closing the tab would lose them. */
  mayNotSurvive?: boolean;
  start: () => Promise<{ ok: true } | { ok: false; reason: string }>;
  /** false: the server was not told (this device stopped anyway), so the question says so and Stop can be pressed again. */
  stop: () => Promise<boolean>;
}

/**
 * This device's part in the recording of the call it is in. `setTap` hands the controller to useCall (null when there is
 * none), so the call tells it of every track change in the same step.
 */
export function useCallRecording(args: {
  /** P1809 D14: a guest is told and can stop it, but their device records nothing (as a browser that cannot record). */
  held?: boolean;
  account: string | null;
  conversationId: string | null;
  call: Pick<UseCall, 'status' | 'room'>;
  uploads: RecordingUploads;
  setTap: (tap: RecordingTap | null) => void;
}): CallRecording {
  const { account, conversationId, call, uploads, setTap, held = false } = args;
  const inCall = call.status === 'in-call' || call.status === 'reconnecting';
  const active = !!account && !!conversationId && inCall;
  const env = useMemo(() => ({ onPhone: isPhoneOrTablet(), format: held ? null : pickRecorderFormat() }), [held]);
  const [snapshot, setSnapshot] = useState<RecordingSnapshot>(OFF);
  const [mayNotSurvive, setMayNotSurvive] = useState(false);
  const controller = useRef<RecordingController | null>(null);
  const { uploader, ledger, pacing } = uploads;
  // Test doubles of the call may lack `room`; a call without it has no uplink to read and no channel to nudge.
  const callRoom = call.room;
  const room = useCallback(() => (callRoom ? callRoom() : null), [callRoom]);
  const uplink = useCallback(() => readUplink(room()), [room]);

  useEffect(() => {
    if (!active || !account || !conversationId || !ledger) return;
    const store = recordingSegmentStore();
    const c = new RecordingController({
      userId: account, conversationId, deviceId: recordingDeviceId(account), label: env.onPhone ? 'phone' : 'computer',
      onPhone: env.onPhone, format: env.format, api: API, store, ledger,
      stored: () => {
        uploader?.poke();
        setMayNotSurvive(store.degraded); // never silent (spec Risks): the pill says so while it lasts
      },
      visible: () => document.visibilityState === 'visible',
      // The browser's recorder has the slice of the interface the recorder uses (its event handlers take a BlobEvent).
      createRecorder: (stream, options) => new MediaRecorder(stream, options) as unknown as RecorderLike,
      createAudioContext: () => new AudioContext(),
      onChange: (s) => {
        setSnapshot(s);
        setMayNotSurvive(s.mine.kind === 'recording' && store.degraded);
      },
    });
    controller.current = c;
    setTap(c);
    // P1809 D14: a guest's device has nothing to start or stop, so their hidden tab asks nothing; the poll reads once it is shown.
    const follow = () => { if (!held || document.visibilityState !== 'hidden') void c.refresh(); };
    follow();
    const stopPoll = startVisiblePoll(follow, RECORDING_POLL_MS);
    const stopNudge = onRecordingNudge(room(), follow);
    return () => {
      stopPoll();
      stopNudge();
      setTap(null);
      controller.current = null;
      void c.dispose();
      setSnapshot(OFF);
    };
  }, [active, account, conversationId, ledger, uploader, env, held, room, setTap]);

  // §5: the queue's pacing follows the call. Outside a call it sends at full speed, and is told so at once.
  useEffect(() => {
    if (!inCall) {
      pacing.current = AFTER_CALL;
      uploader?.poke();
      return;
    }
    pacing.current = { phase: 'in-call', quality: 'unknown' };
    let alive = true;
    const lasting = lastingCpuLimit();
    const read = async () => {
      const u = await uplink().catch(() => null);
      if (!alive || !u) return;
      pacing.current = { phase: 'in-call', quality: u.quality };
      controller.current?.cpuPressure(lasting(u.cpuLimited));
    };
    void read();
    const t = setInterval(() => { void read(); }, UPLINK_POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [inCall, uplink, pacing, uploader]);

  const start = useCallback(async () => {
    const c = controller.current;
    if (!c) return { ok: false as const, reason: 'not_in_call' };
    const r = await c.pressStart();
    if (r.ok) void sendRecordingNudge(room());
    return r;
  }, [room]);

  const stop = useCallback(async (): Promise<boolean> => {
    const c = controller.current;
    if (!c) return true;
    const told = await c.pressStop();
    void sendRecordingNudge(room());
    return told;
  }, [room]);

  return { snapshot, canRecord: !env.onPhone && !!env.format, onPhone: env.onPhone, mayNotSurvive, start, stop };
}
