/**
 * @file CallBarPrototype.tsx
 * @description P1863 stage 1: versions A, B and C of the minimised call's bar, clickable, beside today's. DEV-gated at
 * /tree/call-bar. Fake data, no network. Every choice lives in the address; ?full=a fills the window with one version, so it
 * can be tried on a real phone.
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { cn } from '@/lib/utils';
import {
  BUTTON_LOOKS, CALL_KINDS, COLOURS, MUTED_LOOKS, PAGES, STATES, VERSIONS, WIDTHS, pick,
  type ButtonLook, type CallKind, type CallState, type Choice, type Colour, type MutedLook, type PageKind, type Version,
} from './call-bar-options';
import { MockCallBar } from './mock-bars';
import { MockCallScreen, MockPage, SmallPicture } from './mock-pages';

interface Settings { colour: Colour; look: ButtonLook; mutedLook: MutedLook; state: CallState; page: PageKind; kind: CallKind }

const START_SECONDS = 754;
const NARROW_BELOW = 640;
const DESKTOP_WIDTH = 1100;

function useSeconds() {
  const [seconds, setSeconds] = useState(START_SECONDS);
  useEffect(() => {
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return seconds;
}

/** One version over one page. Remounted (by key) when the state or page changes, so it starts fresh. */
function Scene({ version, settings, narrow }: { version: Version; settings: Settings; narrow: boolean }) {
  const { state, page, kind } = settings;
  const [view, setView] = useState<'away' | 'call' | 'gone'>('away');
  const [muted, setMuted] = useState(state === 'muted');
  const [pictureHidden, setPictureHidden] = useState(false);
  const seconds = useSeconds();
  const back = () => setView('call');
  const gone = () => setView('gone');
  if (view === 'call') return <MockCallScreen people={state === 'waiting'} long={state === 'long'} onMinimise={() => setView('away')} />;
  const bar = view === 'gone' ? null : (
    <MockCallBar
      version={version} colour={settings.colour} look={settings.look} mutedLook={settings.mutedLook} state={state}
      narrow={narrow} muted={muted} seconds={seconds}
      onReturn={back} onMute={() => setMuted((m) => !m)} onLeave={gone} onDismiss={gone}
    />
  );
  const hasVideo = kind === 'video' && !['ringing', 'lost', 'ended'].includes(state);
  return (
    <div className="relative h-full bg-white">
      <MockPage kind={page} bar={bar} narrow={narrow} shortBar={version === 'today'} />
      {version === 'c' && !narrow && hasVideo && !pictureHidden && view === 'away' && <SmallPicture onReturn={back} onHide={() => setPictureHidden(true)} />}
      {view === 'gone' && (
        <button type="button" onClick={() => setView('away')} className="absolute inset-x-4 bottom-24 z-10 mx-auto min-h-11 max-w-xs rounded-md border border-blue-600 bg-blue-50 text-sm font-medium text-blue-700">
          The bar is gone. Show it again
        </button>
      )}
    </div>
  );
}

function Switch<T extends string>({ label, choices, value, onPick }: { label: string; choices: readonly Choice<T>[]; value: T; onPick: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      <span className="w-full text-sm font-medium sm:w-32">{label}</span>
      {choices.map((c) => (
        <button
          key={c.id} type="button" aria-pressed={c.id === value} onClick={() => onPick(c.id)}
          className={cn('min-h-10 rounded-full border border-blue-600 px-3.5 text-sm font-medium', c.id === value ? 'bg-blue-600 text-white' : 'bg-blue-50 text-blue-700')}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

function useNarrowWindow() {
  const [narrow, setNarrow] = useState(() => window.innerWidth < NARROW_BELOW);
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < NARROW_BELOW);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return narrow;
}

export function CallBarPrototype() {
  const [params, setParams] = useSearchParams();
  const narrowWindow = useNarrowWindow();
  // Filling the window is its own history step, so the browser's Back returns to all versions.
  const set = (key: string) => (value: string) => setParams((p) => { p.set(key, value); return p; }, { replace: key !== 'full' });
  const settings: Settings = {
    colour: pick(COLOURS, params.get('colour'), 'green'),
    look: pick(BUTTON_LOOKS, params.get('button'), 'border'),
    mutedLook: pick(MUTED_LOOKS, params.get('muted'), 'white'),
    state: pick(STATES, params.get('state'), 'normal'),
    page: pick(PAGES, params.get('page'), 'chat'),
    kind: pick(CALL_KINDS, params.get('call'), 'video'),
  };
  const width = pick(WIDTHS, params.get('width'), '375');
  const sceneKey = `${settings.state}-${settings.page}`;
  const full = VERSIONS.find((v) => v.id === params.get('full'));

  if (full) return <div className="h-dvh"><Scene key={sceneKey} version={full.id} settings={settings} narrow={narrowWindow} /></div>;

  const desktop = width === 'desktop';
  const frame = desktop ? { width: DESKTOP_WIDTH, height: 560 } : { width: Number(width), height: 600 };
  return (
    <main className="px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-semibold">The way back to a call (P1863)</h1>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
        You left the call screen and are on another page. Press the bar to go back, mute or leave. Everything here is fake.
      </p>
      <div className="mt-5 space-y-3">
        <Switch label="Screen" choices={WIDTHS} value={width} onPick={set('width')} />
        <Switch label="Colour" choices={COLOURS} value={settings.colour} onPick={set('colour')} />
        <Switch label="Page" choices={PAGES} value={settings.page} onPick={set('page')} />
        <Switch label="State" choices={STATES} value={settings.state} onPick={set('state')} />
        <Switch label="Return button" choices={BUTTON_LOOKS} value={settings.look} onPick={set('button')} />
        <Switch label="Mute while muted" choices={MUTED_LOOKS} value={settings.mutedLook} onPick={set('muted')} />
        <Switch label="Call" choices={CALL_KINDS} value={settings.kind} onPick={set('call')} />
      </div>
      <div className={cn('mt-8 flex gap-8', desktop ? 'flex-col' : 'flex-wrap')}>
        {VERSIONS.map((v) => (
          <section key={v.id} data-testid={`version-${v.id}`} className="min-w-0 max-w-full" style={desktop ? undefined : { width: frame.width }}>
            <div className={desktop ? 'mb-3' : 'mb-3 min-h-[132px]'}>
              <h2 className="text-base font-semibold">{v.label}</h2>
              <p className="mt-1 text-sm">{v.how}</p>
              <button type="button" onClick={() => set('full')(v.id)} className="mt-1 min-h-10 text-sm font-medium text-blue-700 underline">Fill the window (Back returns here)</button>
            </div>
            <div className="max-w-full overflow-x-auto">
              <div data-testid={`frame-${v.id}`} className="overflow-hidden rounded-xl border border-zinc-400 shadow-md" style={frame}>
                <Scene key={sceneKey} version={v.id} settings={settings} narrow={!desktop} />
              </div>
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
