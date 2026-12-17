/**
 * @file FaceAvatarControls.tsx
 * @description The controls and smoothness meter shown while the face-avatar prototype is running.
 */
import { Button } from '@/components/ui/button';
import { AVATARS, type AvatarId } from './avatar-list';
import type { AmplifyLevel } from './expression';
import type { FaceAvatarState } from './use-face-avatar';

const AMPLIFY: { id: AmplifyLevel; label: string }[] = [
  { id: 'off', label: 'Off' }, { id: 'medium', label: 'Medium' }, { id: 'strong', label: 'Strong' },
];
const SLOW_TEXT = 'Below 10 readings a second the avatar looks jerky. Try light mode.';
const SLOW_LIGHT_TEXT = 'Still below 10 readings a second in light mode. This phone is too slow for a smooth avatar.';
const RING = 'ring-2 ring-blue-600 ring-offset-1';

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-10 cursor-pointer items-center gap-3 text-sm">
      <input type="checkbox" role="switch" className="h-5 w-5 accent-blue-600" checked={checked} onChange={(ev) => onChange(ev.target.checked)} />
      {label}
    </label>
  );
}

function CalibrationRow({ fa }: { fa: FaceAvatarState }) {
  const { calib, count, start, reset } = fa.calibration;
  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" className="h-10" disabled={calib === 'count' || calib === 'collecting'} onClick={start}>Calibrate resting face</Button>
      <span className="text-sm" role="status">
        {calib === 'count' && `Relax your face… ${count}`}
        {calib === 'collecting' && 'Relax your face…'}
        {calib === 'done' && 'Calibrated'}
        {calib === 'failed' && "Couldn't see your face. Try again."}
      </span>
      {calib === 'done' && <Button variant="outline" className="h-10" onClick={reset}>Reset</Button>}
    </div>
  );
}

interface ControlsProps {
  fa: FaceAvatarState;
  avatar: AvatarId;
  onAvatar: (id: AvatarId) => void;
  preview: boolean;
  onPreview: (v: boolean) => void;
}

export function FaceAvatarControls({ fa, avatar, onAvatar, preview, onPreview }: ControlsProps) {
  const { stats } = fa;
  return (
    <div className="flex w-full flex-col gap-3">
      {fa.noFace && <p className="text-center text-sm" role="status">Can&apos;t see your face. Move into the light.</p>}

      <div className="flex gap-2" role="group" aria-label="Avatar">
        {AVATARS.map((a) => (
          <Button key={a.id} variant="outline" className={`h-10 flex-1 ${avatar === a.id ? RING : ''}`} aria-pressed={avatar === a.id} onClick={() => onAvatar(a.id)}>
            {a.label}
          </Button>
        ))}
      </div>

      <CalibrationRow fa={fa} />

      <div className="flex items-center gap-2" role="group" aria-label="Amplify">
        <span className="text-sm">Amplify</span>
        {AMPLIFY.map((a) => (
          <Button key={a.id} variant="outline" className={`h-10 flex-1 ${fa.amplify === a.id ? RING : ''}`} aria-pressed={fa.amplify === a.id} onClick={() => fa.setAmplifyLevel(a.id)}>
            {a.label}
          </Button>
        ))}
      </div>

      <Switch label="Light mode (for slower phones)" checked={fa.light} onChange={fa.setLightMode} />
      <Switch label="Show my camera" checked={preview} onChange={onPreview} />

      <p className="font-mono text-xs">
        Face readings: {stats.readings}/s · Frames: {stats.frames}/s · Reading time: {Math.round(stats.ms)} ms
      </p>
      {stats.slow && <p className="text-xs text-red-700">{fa.light ? SLOW_LIGHT_TEXT : SLOW_TEXT}</p>}
    </div>
  );
}
