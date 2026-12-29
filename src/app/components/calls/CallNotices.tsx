/**
 * @file CallNotices.tsx
 * @description P1711 D8, kept on the D24 call screen: the microphone was lost (ask again), the camera could not be opened
 * or sent, and the browser blocks the call's sound (Turn on sound).
 */
import { useLanguage } from '@/i18n/use-language';
import { CallPlanBanner } from './CallPlanBanner';
import { useState } from 'react';
import { WeakConnectionNotice } from './ConnectionBars';
import { Button } from '@/components/ui/button';
import type { UseCall } from '@/lib/calls/use-call';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { cn } from '@/lib/utils';
import { DEVICE_MENU_COPY } from './device-menu-model';
import { ON_DARK } from './room/room-style';
import { useBringsControlsBack } from './room/hidden-controls-context';
export { HostMutedLine } from './HostMutedLine';

function MicAgain({ call }: { call: UseCall }) {
  useLanguage();
  const [asking, setAsking] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <p role="alert">{ROOM_CALL_COPY.micLost}</p>
      <Button
        data-testid="chat-call-mic-again"
        className={cn('min-h-10', ON_DARK)}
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

/** P1822: the plan banner (call ending, a guest's 5 minutes) sits above the device notices. */
export function CallNotices({ call, extra, planConversationId, planUserId = null }: { call: UseCall; extra?: string | null; planConversationId?: string | null; planUserId?: string | null }) {
  return (
    <>
      {planConversationId && <CallPlanBanner conversationId={planConversationId} userId={planUserId} active />}
      <WeakConnectionNotice tiles={call.tiles} connected={call.status === 'in-call'} />
      <CallDeviceNotices call={call} extra={extra} />
    </>
  );
}

/** Each line by its name; a camera that fails in another way is another line. */
const linesOf = (call: UseCall, camera: string | null, extra?: string | null) =>
  [call.hostMuted === true && call.muted && 'host-muted', call.micLost && 'mic', camera, call.shareRefused && 'share', extra, call.audioBlocked && 'sound'].filter((l): l is string => Boolean(l));

function CallDeviceNotices({ call, extra }: { call: UseCall; extra?: string | null }) {
  useLanguage();
  // P1777: a device chosen by hand that could not be used says so here; the old one stays on.
  const camera = call.cameraError ? (call.cameraSendFailed ? ROOM_CALL_COPY.cameraSendFailed : ROOM_CALL_COPY.cameraError) : call.deviceError === 'mic-off' ? ROOM_CALL_COPY.micOff : call.deviceError ? DEVICE_MENU_COPY.failed : null;
  const lines = linesOf(call, camera, extra);
  useBringsControlsBack(lines);
  if (lines.length === 0) return null;
  const hostMuted = call.hostMuted === true && call.muted;
  return (
    <div className="flex flex-col items-center gap-2 px-4 text-center text-sm text-white">
      {hostMuted && <p role="status" data-testid="call-host-muted">{ROOM_CALL_COPY.hostMuted}</p>}
      {call.micLost && <MicAgain call={call} />}
      {camera && <p role="alert">{camera}</p>}
      {call.shareRefused && <p role="alert" data-testid="call-share-refused">{ROOM_CALL_COPY.shareRefused}</p>}
      {extra && <p role="status">{extra}</p>}
      {call.audioBlocked && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <p role="alert" data-testid="chat-call-sound">{ROOM_CALL_COPY.soundBlocked}</p>
          <Button className={cn('min-h-10', ON_DARK)} onClick={() => void call.startAudio()}>{ROOM_CALL_COPY.turnOnSound}</Button>
        </div>
      )}
    </div>
  );
}
