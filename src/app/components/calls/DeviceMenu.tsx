/**
 * @file DeviceMenu.tsx
 * @description P1777 D1: choose microphone, camera and speaker. A small arrow beside the microphone and camera buttons
 * opens that list (the microphone's also lists speakers and shows a live level); on a phone one control opens all three
 * lists in one sheet. Used in the event lobby, on the ringing screen and in the call.
 *
 * - The browser names devices only after permission. Before that the list shows one line and an Allow button; nothing is
 *   asked until it is pressed.
 * - The level opens the microphone only while the menu is open (a copy of the call's own when a call holds it) and lets
 *   go when the menu closes.
 * - Picking never mutes, unmutes or turns a camera on. A pick that fails keeps the old device and says so here.
 */
import { useLanguage } from '@/i18n/use-language';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Check, ChevronUp, MoreHorizontal, Settings2 } from 'lucide-react';
import { acquireMic } from '@/lib/audio/mic-owner';
import { levelFromTimeDomain } from '@/lib/audio/audio-level';
import { selectedId, useDeviceLists, type DeviceKind, type DeviceLists, type DeviceOption } from '@/lib/calls/call-devices';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useCallSound, useCallSoundMoving, type CallSound } from '@/lib/store-app-call-sound';
import { DEVICE_MENU_COPY, soundOptions, type DeviceActions } from './device-menu-model';



type Section = 'mic' | 'cam';

/** Live level of the microphone while the menu is open. A copy from the tab's one microphone owner, let go on close. */
function useMicLevel(on: boolean, restartKey: string | undefined): number {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let raf = 0;
    void acquireMic().then((s) => {
      if (!live) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = s;
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(s).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        setLevel(levelFromTimeDomain(data));
        raf = requestAnimationFrame(tick);
      };
      tick();
    }, () => undefined);
    return () => {
      live = false;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => undefined);
      setLevel(0);
    };
  }, [on, restartKey]);
  return level;
}

function LevelMeter({ level }: { level: number }) {
  useLanguage();
  return (
    <div role="meter" aria-label={DEVICE_MENU_COPY.level} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)} data-testid="device-menu-level" className="mx-2 mb-2 h-1.5 overflow-hidden rounded-full bg-neutral-300">
      <div className="h-full rounded-full bg-blue-600 transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
    </div>
  );
}

/** One list. A pick that failed says so right under the list it was made in: the sheet scrolls on a small phone. */
function OptionList({ kind, options, checked, failed, onPick }: { kind: DeviceKind; options: DeviceOption[]; checked: string | null; failed: DeviceKind | null; onPick: (kind: DeviceKind, id: string) => void }) {
  useLanguage();
  return (
    <>
      <div role="radiogroup" aria-label={DEVICE_MENU_COPY[kind === 'mic' ? 'microphone' : kind === 'cam' ? 'camera' : 'speaker']}>
        {options.map((o) => {
          const on = o.deviceId === checked;
          return (
            <button
              key={o.deviceId}
              type="button"
              role="radio"
              aria-checked={on}
              data-testid={`device-option-${kind}`}
              data-device-id={o.deviceId}
              onClick={() => onPick(kind, o.deviceId)}
              className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center">{on && <Check className="h-4 w-4 text-blue-600" aria-hidden="true" />}</span>
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
            </button>
          );
        })}
      </div>
      {failed === kind && <p role="alert" data-testid="device-menu-failed" className="px-2 pb-2 pt-1 text-sm text-red-600">{DEVICE_MENU_COPY.failed}</p>}
    </>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <p className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{children}</p>;
}

function AskFirst({ kind, onAllowed }: { kind: Section; onAllowed: () => void }) {
  useLanguage();
  const [asking, setAsking] = useState(false);
  return (
    <div className="flex flex-col gap-2 px-2 pb-2">
      <p className="text-sm text-muted-foreground">{kind === 'mic' ? DEVICE_MENU_COPY.askMic : DEVICE_MENU_COPY.askCam}</p>
      <Button
        type="button"
        size="sm"
        className="min-h-10"
        data-testid={`device-allow-${kind}`}
        aria-busy={asking || undefined}
        onClick={() => {
          if (asking) return;
          setAsking(true);
          void navigator.mediaDevices
            .getUserMedia(kind === 'mic' ? { audio: true } : { video: true })
            .then((s) => s.getTracks().forEach((t) => t.stop()), () => undefined)
            .finally(() => {
              setAsking(false);
              onAllowed();
            });
        }}
      >
        {DEVICE_MENU_COPY.allow}
      </Button>
    </div>
  );
}

interface SoundLists { mics: DeviceOption[]; mic: string | null; speakers: DeviceOption[]; speaker: string | null }

function browserLists(lists: DeviceLists, prefs: Partial<Record<DeviceKind, string>>, actions: DeviceActions): SoundLists {
  return {
    mics: lists.mic, mic: selectedId(lists.mic, actions.inUse?.('mic'), prefs.mic),
    speakers: lists.speaker, speaker: selectedId(lists.speaker, null, prefs.speaker),
  };
}

/** P1942: the check marks are what Android reports, and none when it does not say. */
function appLists(app: CallSound): SoundLists {
  return { mics: soundOptions(app.mics), mic: app.mic, speakers: soundOptions(app.outputs), speaker: app.output };
}

function MenuBody({ sections, lists, prefs, actions, refresh, open }: {
  sections: Section[];
  lists: DeviceLists;
  prefs: Partial<Record<DeviceKind, string>>;
  actions: DeviceActions;
  refresh: () => void;
  open: boolean;
}) {
  useLanguage();
  const [failed, setFailed] = useState<DeviceKind | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const showMic = sections.includes('mic');
  const micNamed = lists.named.mic;
  const reported = useCallSound();
  const app = actions.pickSound ? reported : null; // P1942: the Android app's own lists, in a call
  // While the app moves the sound the level lets go of the microphone: a copy left open would hold the old device.
  const soundMoves = useCallSoundMoving();
  const level = useMicLevel(open && showMic && micNamed && !(app && (busy || soundMoves)), app ? `${app.mic}|${app.split}` : prefs.mic);
  const onPick = useCallback((kind: DeviceKind, id: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFailed(null);
    void (app && actions.pickSound && kind !== 'cam' ? actions.pickSound(kind, id) : actions.pick(kind, id)).then((ok) => setFailed(ok ? null : kind), () => setFailed(kind)).finally(() => {
      busyRef.current = false;
      setBusy(false);
    });
  }, [actions, app]);
  const shown = app ? appLists(app) : browserLists(lists, prefs, actions);
  return (
    <div aria-busy={busy || undefined} data-testid="device-menu-body">
      {showMic && (
        <>
          <Heading>{DEVICE_MENU_COPY.microphone}</Heading>
          {micNamed ? (
            <>
              <OptionList kind="mic" options={shown.mics} checked={shown.mic} failed={failed} onPick={onPick} />
              <LevelMeter level={level} />
            </>
          ) : <AskFirst kind="mic" onAllowed={refresh} />}
          {micNamed && shown.speakers.length > 0 && (
            <>
              <Heading>{DEVICE_MENU_COPY.speaker}</Heading>
              <OptionList kind="speaker" options={shown.speakers} checked={shown.speaker} failed={failed} onPick={onPick} />
            </>
          )}
        </>
      )}
      {sections.includes('cam') && (
        <>
          <Heading>{DEVICE_MENU_COPY.camera}</Heading>
          {lists.named.cam ? (
            <OptionList kind="cam" options={lists.cam} checked={selectedId(lists.cam, actions.inUse?.('cam'), prefs.cam)} failed={failed} onPick={onPick} />
          ) : <AskFirst kind="cam" onAllowed={refresh} />}
        </>
      )}
    </div>
  );
}

/** The same lists inside a sheet (P1857: More, "Mic, camera, speaker"). */
export function DeviceLists({ sections, actions }: { sections: Section[]; actions: DeviceActions }) {
  useLanguage();
  const { lists, refresh, prefs } = useDeviceLists(true);
  return <MenuBody sections={sections} lists={lists} prefs={prefs} actions={actions} refresh={refresh} open />;
}

const TRIGGER_TONE = {
  dark: 'bg-white/15 text-white hover:bg-white/25 focus-visible:ring-white focus-visible:ring-offset-neutral-900',
  // Inside the call controls' grey pill (UAT: as Google Meet): no fill of its own, a light hover.
  pill: 'text-white hover:bg-white/15 focus-visible:ring-white focus-visible:ring-offset-neutral-900',
  light: 'border border-border bg-background text-foreground hover:bg-accent focus-visible:ring-blue-600 focus-visible:ring-offset-background',
} as const;

/**
 * One menu. `variant`: 'arrow' sits beside a microphone or camera button (sm and up); 'sheet' is the phone's one control
 * for all three lists. Both are at least 40px. 'more' (P1918) is 'sheet' inside the call's dock while it rings: the size of
 * the dock's other buttons (44, 48, 56 px, as RoundButton's `narrow`) and More's three dots.
 */
export function DeviceMenu({ sections, actions, variant, tone = 'dark', className }: {
  sections: Section[];
  actions: DeviceActions;
  variant: 'arrow' | 'sheet' | 'more';
  tone?: keyof typeof TRIGGER_TONE;
  className?: string;
}) {
  useLanguage();
  const [open, setOpen] = useState(false);
  const { lists, refresh, prefs } = useDeviceLists(open);
  const label = sections.length > 1 ? DEVICE_MENU_COPY.allOptions : sections[0] === 'mic' ? DEVICE_MENU_COPY.micOptions : DEVICE_MENU_COPY.camOptions;
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          data-testid={variant === 'arrow' ? `device-menu-${sections[0]}` : 'device-menu-all'}
          className={cn(
            'flex shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
            variant === 'arrow' ? 'h-10 w-10' : 'h-12 w-12 max-[359px]:h-11 max-[359px]:w-11',
            variant === 'more' && 'sm:h-14 sm:w-14',
            TRIGGER_TONE[tone],
            className,
          )}
        >
          {variant === 'arrow' && <ChevronUp className="h-4 w-4" aria-hidden="true" />}
          {variant === 'sheet' && <Settings2 className="h-5 w-5" aria-hidden="true" />}
          {variant === 'more' && <MoreHorizontal className="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />}
        </button>
      </PopoverPrimitive.Trigger>
      {/* Not portalled: drawn inside the call screen, so its focus trap and Escape handling see the menu as its own. */}
      <PopoverPrimitive.Content
        side="top"
        align="center"
        // More sits inside the dock's 10 px padding: its lists clear the dock by the gap an arrow's menu has above its button.
        sideOffset={variant === 'more' ? 18 : 8}
        collisionPadding={8}
        role="dialog"
        aria-label={label}
        data-testid="device-menu"
        tabIndex={-1}
        // Focus the menu itself, not its first entry: the lists arrive after opening and replace the entries, which
        // dropped focus to the page (keyboard check at four sizes). Tab then reaches the first option.
        onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus(); }}
        className="z-[60] max-h-[min(70dvh,28rem)] w-[min(20rem,calc(100vw-1rem))] overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg outline-none"
      >
        <MenuBody sections={sections} lists={lists} prefs={prefs} actions={actions} refresh={refresh} open={open} />
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Root>
  );
}
