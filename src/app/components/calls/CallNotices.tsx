/**
 * @file CallNotices.tsx
 * @description P1711 D8, kept on the D24 call screen: the microphone was lost (ask again), the camera could not be opened
 * or sent, and the browser blocks the call's sound (Turn on sound).
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { UseCall } from '@/lib/calls/use-call';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';

function MicAgain({ call }: { call: UseCall }) {
  const [asking, setAsking] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <p role="alert">{ROOM_CALL_COPY.micLost}</p>
      <Button
        data-testid="chat-call-mic-again"
        className="min-h-10"
        aria-busy={asking}
        onClick={() => {
          if (asking) return;
          setAsking(true);
          void Promise.resolve(call.reacquireMic()).finally(() => setAsking(false));
        }}
      >
        {asking ? ROOM_CALL_COPY.micAsking : ROOM_CALL_COPY.micAskAgain}
      </Button>
    </div>
  );
}

export function CallNotices({ call, extra }: { call: UseCall; extra?: string | null }) {
  const camera = call.cameraError ? (call.cameraSendFailed ? ROOM_CALL_COPY.cameraSendFailed : ROOM_CALL_COPY.cameraError) : null;
  if (!call.micLost && !camera && !call.audioBlocked && !extra) return null;
  return (
    <div className="flex flex-col items-center gap-2 px-4 text-center text-sm text-white">
      {call.micLost && <MicAgain call={call} />}
      {camera && <p role="alert">{camera}</p>}
      {extra && <p role="status">{extra}</p>}
      {call.audioBlocked && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <p role="alert" data-testid="chat-call-sound">{ROOM_CALL_COPY.soundBlocked}</p>
          <Button className="min-h-10" onClick={() => void call.startAudio()}>{ROOM_CALL_COPY.turnOnSound}</Button>
        </div>
      )}
    </div>
  );
}
