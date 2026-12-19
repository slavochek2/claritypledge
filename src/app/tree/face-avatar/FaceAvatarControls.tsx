/**
 * @file FaceAvatarControls.tsx
 * @description The controls and smoothness meter shown while the face-avatar prototype is running.
 */
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { CHARACTER_LIST, DRAWINGS, type AvatarId } from './avatar-list';
import type { Stats } from './face-loop';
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

function TestButtons({ onPanel }: Pick<ControlsProps, 'onPanel'>) {
  return (
    <>
      <p className="pt-2 text-sm">For testing</p>
      <Button variant="outline" className="h-10" onClick={() => onPanel('movement')}>Movement test</Button>
      <Button variant="outline" className="h-10" onClick={() => onPanel('takes')}>Record test takes</Button>
    </>
  );
}

function Meter({ stats }: { stats: Stats }) {
  return (
    <p className="font-mono text-xs">
      Camera: {stats.camera}/s · Face readings: {stats.readings}/s · Frames: {stats.frames}/s · Reading time: {Math.round(stats.ms)} ms
    </p>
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
  onPanel: (panel: 'pull' | 'movement' | 'takes') => void;
  guest: boolean;
}

export function FaceAvatarControls({ fa, avatar, can3D, onAvatar, preview, onPreview, inspect, onInspect, onPanel, guest }: ControlsProps) {
  const { stats } = fa;
  return (
    <div className="flex w-full flex-col gap-3">
      {!can3D && <p className="text-sm">This browser can&apos;t draw 3D, so only the flat drawings are shown.</p>}
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Avatar">
        {[...(can3D ? CHARACTER_LIST : []), ...DRAWINGS].map((a) => (
          <Button key={a.id} variant={avatar === a.id ? 'default' : 'outline'} className="h-10 min-w-0 px-1 max-[359px]:text-[13px]" aria-pressed={avatar === a.id} onClick={() => onAvatar(a.id)}>
            {a.label}
          </Button>
        ))}
      </div>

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

      {(stats.slow || fa.light) && <Toggle label="Light mode (simpler picture, then fewer readings)" checked={fa.light} onChange={fa.setLightMode} />}
      <Toggle label="Show my camera" checked={preview} onChange={onPreview} />
      {!guest && <Toggle label="Show what the reader sees" checked={inspect} onChange={onInspect} />}

      <div className="flex flex-col gap-2">
        <Button variant="outline" className="h-10" onClick={() => onPanel('pull')}>Pull faces for 20 seconds</Button>
        <p className="text-xs text-muted-foreground">Optional. The avatar works without it.</p>
        {!guest && <TestButtons onPanel={onPanel} />}
      </div>

      {!guest && <Meter stats={stats} />}
      {stats.slow && <p className="text-xs text-destructive">{fa.light ? SLOW_LIGHT_TEXT : SLOW_TEXT}</p>}
      <Button variant="outline" className="h-10" onClick={fa.stop}>Turn off camera</Button>
    </div>
  );
}
