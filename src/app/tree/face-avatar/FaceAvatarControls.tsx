/**
 * @file FaceAvatarControls.tsx
 * @description The controls and smoothness meter shown while the face-avatar prototype is running.
 */
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { CHARACTER_LIST, DRAWINGS, type AvatarId } from './avatar-list';
import type { AmplifyLevel } from './signal';
import type { FaceAvatarState } from './use-face-avatar';

const AMPLIFY: { id: AmplifyLevel; label: string }[] = [
  { id: 'off', label: 'Off' }, { id: 'medium', label: 'Medium' }, { id: 'strong', label: 'Strong' },
];
const SLOW_TEXT = 'Below 10 readings a second the avatar looks jerky. Try light mode.';
const SLOW_LIGHT_TEXT = 'Still below 10 readings a second in light mode. This phone is too slow for a smooth avatar.';

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-10 cursor-pointer items-center gap-3 text-sm">
      <Checkbox className="h-5 w-5" checked={checked} onCheckedChange={(c) => onChange(c === true)} />
      {label}
    </label>
  );
}

function CalibrationRow({ fa }: { fa: FaceAvatarState }) {
  const { calib, count, hasBaseline, start, reset } = fa.calibration;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-2">
        <Button variant="outline" className="h-10 min-w-0 flex-1 px-2" disabled={calib === 'count' || calib === 'collecting'} onClick={start}>Calibrate resting face</Button>
        {hasBaseline && <Button variant="outline" className="h-10 px-3" onClick={reset}>Reset</Button>}
      </div>
      <span className="min-h-5 text-sm" role="status">
        {calib === 'count' && `Relax your face… ${count}`}
        {calib === 'collecting' && 'Relax your face…'}
        {calib === 'done' && 'Calibrated'}
        {calib === 'failed' && "Couldn't see your face. Try again."}
      </span>
    </div>
  );
}

interface ControlsProps {
  fa: FaceAvatarState;
  avatar: AvatarId;
  /** False when this browser cannot draw 3D: only the flat drawings are offered. */
  can3D: boolean;
  onAvatar: (id: AvatarId) => void;
  preview: boolean;
  onPreview: (v: boolean) => void;
  inspect: boolean;
  onInspect: (v: boolean) => void;
  onPanel: (panel: 'movement' | 'range' | 'takes') => void;
}

export function FaceAvatarControls({ fa, avatar, can3D, onAvatar, preview, onPreview, inspect, onInspect, onPanel }: ControlsProps) {
  const { stats } = fa;
  return (
    <div className="flex w-full flex-col gap-3">
      {fa.noFace && <p className="text-center text-sm" role="status">Can&apos;t see your face. Move into the light.</p>}

      {!can3D && <p className="text-sm">This browser can&apos;t draw 3D, so only the flat drawings are shown.</p>}
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Avatar">
        {[...(can3D ? CHARACTER_LIST : []), ...DRAWINGS].map((a) => (
          <Button key={a.id} variant={avatar === a.id ? 'default' : 'outline'} className="h-10 min-w-0 px-2" aria-pressed={avatar === a.id} onClick={() => onAvatar(a.id)}>
            {a.label}
          </Button>
        ))}
      </div>

      <CalibrationRow fa={fa} />

      <div className="flex flex-col gap-1" role="group" aria-label="Amplify">
        <span className="text-sm">Amplify</span>
        <div className="flex gap-2">
          {AMPLIFY.map((a) => (
            <Button key={a.id} variant={fa.amplify === a.id ? 'default' : 'outline'} className="h-10 min-w-0 flex-1 px-2" aria-pressed={fa.amplify === a.id} onClick={() => fa.setAmplifyLevel(a.id)}>
              {a.label}
            </Button>
          ))}
        </div>
      </div>

      <Toggle label="Light mode (for slower phones)" checked={fa.light} onChange={fa.setLightMode} />
      <Toggle label="Show my camera" checked={preview} onChange={onPreview} />
      <Toggle label="Show what the reader sees" checked={inspect} onChange={onInspect} />

      <div className="flex flex-col gap-2">
        <Button variant="outline" className="h-10" onClick={() => onPanel('movement')}>Movement test</Button>
        <Button variant="outline" className="h-10" onClick={() => onPanel('range')}>My biggest movements</Button>
        <Button variant="outline" className="h-10" onClick={() => onPanel('takes')}>Record test takes</Button>
      </div>

      <p className="font-mono text-xs">
        Camera: {stats.camera}/s · Face readings: {stats.readings}/s · Frames: {stats.frames}/s · Reading time: {Math.round(stats.ms)} ms
      </p>
      {stats.slow && <p className="text-xs text-destructive">{fa.light ? SLOW_LIGHT_TEXT : SLOW_TEXT}</p>}
      <Button variant="outline" className="h-10" onClick={fa.stop}>Turn off camera</Button>
    </div>
  );
}
