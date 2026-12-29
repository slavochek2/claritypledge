/**
 * @file GuestTile.tsx
 * @description The person's own tile on every screen before the call (P1825 the waiting screen; P1809, founder 2026-12-15, from the
 * first one, like Meet): camera off by default, initials on a dark tile, and the microphone and camera toggles, drawn as the call tray's Mute and Camera, arrow included (P1857 D49, D77). The choices live in
 * use-guest-preview.ts, held by the page, so they carry from one screen to the next and into the call.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Video, VideoOff } from 'lucide-react';
import { MuteIcon } from '@/app/components/calls/MuteIcon';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import { DevicePill } from '@/app/components/calls/DevicePill';
import type { GuestPreview } from './use-guest-preview';
import { hintText, unblockLine } from './guest-waiting-copy';
import { DARK_MUTED, DARK_TILE } from './meeting-dark';

function Toggle({ on, label, hint, onClick, disabled, children }: {
  on: boolean;
  label: string;
  hint: string | null;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    // As wide as its circle at every size, so the arrow stands right beside it (D119); a longer hint stands centred under it.
    <div className="flex w-12 flex-col items-center gap-1 sm:w-14">
      <button
        type="button"
        aria-label={label}
        aria-pressed={on}
        aria-disabled={disabled || undefined}
        onClick={onClick}
        className={cn(
          // The call tray's own Mute and Camera (RoundButton): neutral while on, filled light while off.
          'flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-900 sm:h-14 sm:w-14',
          on ? 'bg-white/15 text-white hover:bg-white/25' : 'bg-white text-neutral-900 hover:bg-white/90',
          'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
        )}
      >
        {children}
      </button>
      <span className={cn('min-h-4 w-max max-w-28 text-center text-xs', DARK_MUTED)} data-testid={hint ? 'guest-hint' : undefined}>{hint}</span>
    </div>
  );
}

/** What the browser blocks, in one line on how to undo it (P1857 D84); null when it blocks nothing. */
function blockedLine(mic: boolean, cam: boolean): string | null {
  if (!mic && !cam) return null;
  return unblockLine(mic && cam ? 'microphone and camera' : mic ? 'microphone' : 'camera'); // i18n-ignore: keys unblockLine switches on
}

/** D105: on only while sound really comes in; the call's own dots move when you speak (MuteIcon.tsx). Crossed out with "Allow
 *  microphone" while the browser was not asked, or blocks it. */
function MicToggle({ preview, onPress }: { preview: TilePreview; onPress: () => void }) {
  useLanguage();
  const { micLive, speaking, micLine, micHint, toggleMic } = preview;
  const label = micLive ? t`Turn off microphone` : (micLine === 'allow-mic' && hintText(micLine)) || t`Turn on microphone`;
  return (
    <Toggle on={micLive} label={label} hint={hintText(micLine)} onClick={() => { onPress(); toggleMic(); }} disabled={micHint === 'no-mic'}>
      <MuteIcon muted={!micLive} speaking={speaking} className="h-5 w-5" />
    </Toggle>
  );
}

/** `toggleMic` is the question's (use-mic-question.ts): it knows whether a press must ask the browser. */
type TilePreview = GuestPreview & { toggleMic: () => void };

/** Before they are signed in only the name they typed is known; after it, their own photo or colour (P1955). */
interface TilePerson { name: string; avatarUrl?: string | null | undefined; avatarColor?: string | undefined; hasPledged?: boolean | undefined }

export function GuestTile({ preview, person }: { preview: TilePreview; person: TilePerson }) {
  useLanguage();
  const { camOn, stream, micHint, camHint, toggleCamera, devices } = preview;
  const undo = blockedLine(micHint === 'allow-mic', camHint === 'blocked');
  // A press the browser refuses without asking changes nothing else on screen: the way to allow it stands out then.
  const [pressed, setPressed] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  return (
    <div className="flex w-full flex-col gap-3">
      <div className={`relative flex aspect-video max-h-[var(--guest-tile-max-h,none)] w-full items-center justify-center overflow-hidden rounded-2xl ${DARK_TILE}`} data-testid="guest-tile">
        {stream ? (
          <video ref={videoRef} autoPlay playsInline muted data-testid="guest-preview" className="h-full w-full -scale-x-100 object-cover" />
        ) : (
          <PersonAvatar person={{ name: person.name?.trim() || t`You`, avatarUrl: person.avatarUrl ?? null, hasPledged: person.hasPledged ?? false, ...(person.avatarColor && { avatarColor: person.avatarColor }) }} size="lg" />
        )}
      </div>
      {/* 24 px apart at every size, so two hints of the longest width never touch. */}
      <div className="flex items-start justify-center gap-6">
        {/* D59, D77, D104, D119: the arrow and its button are one pill, as in the call, on a phone too. */}
        <DevicePill section="mic" actions={devices} phoneArrow>
          <MicToggle preview={preview} onPress={() => setPressed(true)} />
        </DevicePill>
        <DevicePill section="cam" actions={devices} phoneArrow>
          <Toggle on={camOn} label={camOn ? t`Turn off camera` : t`Turn on camera`} hint={hintText(camHint)} onClick={() => void toggleCamera()}>
            {camOn ? <Video className="h-5 w-5" aria-hidden="true" /> : <VideoOff className="h-5 w-5" aria-hidden="true" />}
          </Toggle>
        </DevicePill>
      </div>
      {undo && <p data-testid="guest-unblock" role={pressed ? 'alert' : undefined} className={cn('text-center', pressed ? 'text-sm font-medium text-white' : cn('text-xs', DARK_MUTED))}>{undo}</p>}
    </div>
  );
}
