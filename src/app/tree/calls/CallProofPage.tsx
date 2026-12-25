/**
 * @file CallProofPage.tsx
 * @description P1688 step one: the development-only call page at /tree/calls. A signed-in person
 * types a chat id, joins that chat's call, and sees a tile per person with microphone, camera and
 * leave controls. The room capture bar is mounted here so a call and a transcript can run together;
 * "Start transcript" uses the same startCapture the chat's own button uses.
 *
 * Every user-facing string is prefixed `[copy]`: placeholders, the founder rules on wording later.
 * No call surface exists anywhere else (spec Non-Goals).
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useAuth } from '@/auth';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { RoomCaptureBarSlot } from '@/app/components/session/room-capture-bar-slot';
import { CallTileView } from '@/app/components/calls/call-tile';
import { useCall, type UseCall } from '@/lib/calls/use-call';
import { CALL_COPY } from './call-copy';
import { START_CONNECTION_FAILED } from '@/app/components/session/capture-copy';

type Capture = ReturnType<typeof useRoomCapture>;
type PageUser = ReturnType<typeof useAuth>['user'];

/** The transcript starter's own state: a start in flight, and the reason the last one did not start. */
function useTranscriptStart(capture: Capture, chatId: string, user: PageUser) {
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  async function start() {
    if (starting) return;
    setStarting(true);
    setStartError(null);
    try {
      const result = await capture.startCapture({
        eventId: null,
        conversationId: chatId,
        displayName: user?.name || user?.email || 'Participant',
      });
      if (!result.started) setStartError(result.reason === 'connection' ? START_CONNECTION_FAILED : result.reason === 'microphone' ? CALL_COPY.startMicFailed : CALL_COPY.startFailed);
    } catch {
      setStartError(CALL_COPY.startFailed);
    } finally {
      setStarting(false);
    }
  }

  return { starting, startError, setStartError, start };
}

interface JoinFormProps {
  call: UseCall;
  chatId: string;
  setChatId: (id: string) => void;
  idMissing: boolean;
  setIdMissing: (missing: boolean) => void;
  idRef: RefObject<HTMLInputElement | null>;
  relay: boolean;
  setRelay: (relay: boolean) => void;
  locked: boolean;
  busy: boolean;
  captureIdle: boolean;
}

function JoinForm({ call, chatId, setChatId, idMissing, setIdMissing, idRef, relay, setRelay, locked, busy, captureIdle }: JoinFormProps) {
  return (
    <div className="flex flex-col gap-2">
      <label className="text-sm" htmlFor="call-chat-id">{CALL_COPY.chatLabel}</label>
      <Input
        id="call-chat-id"
        ref={idRef}
        data-testid="call-chat-id"
        value={chatId}
        onChange={(e) => {
          setChatId(e.target.value.trim());
          setIdMissing(false);
        }}
        disabled={locked}
        aria-invalid={idMissing}
        className="h-10"
      />
      {idMissing && <p role="alert" data-testid="call-chat-id-missing" className="text-sm">{CALL_COPY.chatIdRequired}</p>}
      <label className="flex min-h-[40px] items-center gap-3 text-sm">
        <Checkbox data-testid="call-relay" className="h-6 w-6" checked={relay} onCheckedChange={(v) => setRelay(v === true)} disabled={busy} />
        {CALL_COPY.forceRelay}
      </label>
      {/* With the transcript bar showing, the bar owns the primary colour: Join steps back to the secondary look. */}
      <Button
        data-testid="call-join"
        variant={captureIdle ? 'default' : 'outline'}
        className="min-h-[40px]"
        disabled={busy}
        onClick={() => {
          if (chatId === '') {
            setIdMissing(true);
            idRef.current?.focus();
            return;
          }
          void call.join(chatId);
        }}
      >
        {call.status === 'joining' ? CALL_COPY.joining : CALL_COPY.join}
      </Button>
      {call.status === 'joining' && (
        <Button data-testid="call-cancel" variant="outline" className="min-h-[40px]" onClick={() => void call.leave()}>
          {CALL_COPY.cancel}
        </Button>
      )}
    </div>
  );
}

function Notices({ call, active }: { call: UseCall; active: boolean }) {
  return (
    <>
      {call.status === 'failed' && call.failure && (
        <p role="alert" data-testid="call-failure">{CALL_COPY.failures[call.failure]}</p>
      )}
      {call.status === 'reconnecting' && <p role="status">{CALL_COPY.reconnecting}</p>}
      {active && call.micLost && <p role="alert" data-testid="call-mic-lost">{CALL_COPY.micLost}</p>}
      {active && call.cameraError && <p role="alert" data-testid={call.cameraSendFailed ? 'call-camera-send-failed' : 'call-camera-error'}>{call.cameraSendFailed ? CALL_COPY.cameraSendFailed : CALL_COPY.cameraError}</p>}
      {active && call.audioBlocked && (
        <div className="flex flex-col gap-2">
          <p role="alert" data-testid="call-sound-blocked">{CALL_COPY.soundBlocked}</p>
          <Button data-testid="call-start-audio" variant="outline" className="min-h-[40px]" onClick={() => void call.startAudio()}>
            {CALL_COPY.turnOnSound}
          </Button>
        </div>
      )}
    </>
  );
}

function ActiveCall({ call }: { call: UseCall }) {
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {call.tiles.map((t) => <CallTileView key={t.identity} tile={t} speakingLabel={CALL_COPY.speaking} mutedLabel={CALL_COPY.mutedMark} />)}
      </div>
      <div className="flex flex-wrap gap-2">
        {call.micLost ? (
          <Button data-testid="call-mic-again" variant="outline" className="min-h-[40px]" onClick={() => void call.reacquireMic()}>
            {CALL_COPY.micAskAgain}
          </Button>
        ) : (
          <Button data-testid="call-mute" variant="outline" className="min-h-[40px]" onClick={() => void call.toggleMute()}>
            {call.muted ? CALL_COPY.micOff : CALL_COPY.micOn}
          </Button>
        )}
        <Button data-testid="call-camera" variant="outline" className="min-h-[40px]" disabled={call.cameraPending} onClick={() => void call.toggleCamera()}>
          {call.cameraOn ? CALL_COPY.camOn : CALL_COPY.camOff}
        </Button>
        <Button data-testid="call-leave" className="min-h-[40px]" onClick={() => void call.leave()}>{CALL_COPY.leave}</Button>
      </div>
    </>
  );
}

interface TranscriptStarterProps {
  starting: boolean;
  startError: string | null;
  onStart: () => void;
}

function TranscriptStarter({ starting, startError, onStart }: TranscriptStarterProps) {
  return (
    <div className="flex flex-col gap-2">
      <Button
        data-testid="call-start-transcript"
        variant="outline"
        className="min-h-[40px]"
        disabled={starting}
        onClick={onStart}
      >
        {starting ? CALL_COPY.starting : CALL_COPY.startTranscript}
      </Button>
      {startError && <p role="alert" data-testid="call-start-error">{startError}</p>}
    </div>
  );
}

export function CallProofPage() {
  const { user } = useAuth();
  const capture = useRoomCapture();
  const [chatId, setChatId] = useState('');
  const [relay, setRelay] = useState(false);
  const [idMissing, setIdMissing] = useState(false);
  const { starting, startError, setStartError, start } = useTranscriptStart(capture, chatId, user);
  const idRef = useRef<HTMLInputElement>(null);
  const call = useCall({ signedIn: !!user, forceRelay: relay });
  const userId = user?.id ?? null;

  // A different person signing in must not inherit the previous person's chat id or transcript error.
  useEffect(() => {
    setChatId('');
    setStartError(null);
    setIdMissing(false);
  }, [userId, setStartError]);

  if (!user) return <p className="p-4">{CALL_COPY.signedOut}</p>;

  const active = call.status === 'in-call' || call.status === 'reconnecting';
  const busy = call.status === 'joining' || call.status === 'leaving';
  const captureIdle = capture.phase === 'idle';
  // The chat id cannot change under a call or a capture that was started for it.
  const locked = busy || active || !captureIdle || starting;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
      <RoomCaptureBarSlot topNav="none" />
      <h1 className="text-xl font-semibold">{CALL_COPY.title}</h1>
      <p data-testid="call-status" data-status={call.status} className="text-xs text-muted-foreground">{CALL_COPY.statusPrefix} {call.status}</p>

      {!active && (
        <JoinForm
          call={call} chatId={chatId} setChatId={setChatId} idMissing={idMissing} setIdMissing={setIdMissing}
          idRef={idRef} relay={relay} setRelay={setRelay} locked={locked} busy={busy} captureIdle={captureIdle}
        />
      )}

      <Notices call={call} active={active} />

      {active && <ActiveCall call={call} />}

      {captureIdle && chatId !== '' && (
        <TranscriptStarter starting={starting} startError={startError} onStart={() => void start()} />
      )}
    </div>
  );
}
