/**
 * @file mock-bars.tsx
 * @description P1863 stage 1: the call bar as it is today and in versions A, B and C (C's bar is A's). A drawing, not the real
 * bar: nothing here may be imported by production code.
 */
import type { ReactNode } from 'react';
import { ArrowLeft, Mic, MicOff, PhoneOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CALL_NAME, LONG_NAME, RETURN_WORDS, statusText, type ButtonLook, type CallState, type Colour, type MutedLook, type Version } from './call-bar-options';

export interface BarProps {
  version: Version;
  colour: Colour;
  look: ButtonLook;
  mutedLook: MutedLook;
  state: CallState;
  narrow: boolean;
  muted: boolean;
  seconds: number;
  onReturn: () => void;
  onMute: () => void;
  onLeave: () => void;
  onDismiss: () => void;
}

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';
const ICON_BTN = `flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${FOCUS}`;
const BAR_COLOUR: Record<Colour, string> = { green: 'bg-green-700', blue: 'bg-blue-700' };

function Controls({ state, muted, mutedLook, onMute, onLeave }: BarProps) {
  const mutedClass = mutedLook === 'white' ? 'bg-white text-zinc-900' : 'border-2 border-white bg-transparent';
  return (
    <div className="flex shrink-0 gap-2">
      {state !== 'nomic' && (
        <button type="button" aria-label={muted ? 'Unmute' : 'Mute'} onClick={onMute} className={cn(ICON_BTN, muted ? mutedClass : 'bg-white/20 hover:bg-white/30')}>
          {muted ? <MicOff className="h-5 w-5" aria-hidden="true" /> : <Mic className="h-5 w-5" aria-hidden="true" />}
        </button>
      )}
      <button type="button" aria-label={state === 'ringing' ? 'Cancel' : 'Leave'} onClick={onLeave} className={cn(ICON_BTN, 'bg-red-600 hover:bg-red-700')}>
        <PhoneOff className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}

function Title({ state, seconds, className }: { state: CallState; seconds: number; className?: string }) {
  return (
    <span className={cn('flex min-w-0 font-medium', className)}>
      <span className="truncate">{state === 'long' ? LONG_NAME : CALL_NAME}</span>
      <span className="shrink-0 whitespace-pre tabular-nums">{` · ${statusText(state, seconds)}`}</span>
      {state === 'waiting' && <span className="shrink-0 whitespace-pre">{' · 1 waiting'}</span>}
    </span>
  );
}

function TodayRow(props: BarProps) {
  return (
    <div className={cn('flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 px-4 py-1 text-sm text-white', BAR_COLOUR[props.colour])}>
      <button type="button" onClick={props.onReturn} className={cn('flex min-h-11 min-w-32 flex-1 flex-col items-start justify-center rounded text-left', FOCUS)}>
        <Title state={props.state} seconds={props.seconds} className="w-full" />
        <span className="text-xs text-white/80">Tap to return</span>
      </button>
      <Controls {...props} />
    </div>
  );
}

function returnButtonClass(look: ButtonLook, colour: Colour) {
  if (look === 'border') return 'border-2 border-white hover:bg-white/15';
  return colour === 'green' ? 'bg-blue-600 hover:bg-blue-800' : 'bg-blue-950 hover:bg-black';
}

function RowA(props: BarProps) {
  const button = (
    <button type="button" onClick={props.onReturn} className={cn('flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-semibold', FOCUS, returnButtonClass(props.look, props.colour))}>
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      {RETURN_WORDS}
    </button>
  );
  if (props.narrow) {
    return (
      <div className={cn('px-4 py-2 text-sm text-white', BAR_COLOUR[props.colour])}>
        <Title state={props.state} seconds={props.seconds} />
        <div className="mt-1.5 flex items-center justify-between gap-2">
          {button}
          <Controls {...props} />
        </div>
      </div>
    );
  }
  return (
    <div className={cn('flex min-h-14 items-center gap-4 px-4 py-2 text-sm text-white', BAR_COLOUR[props.colour])}>
      {button}
      <Title state={props.state} seconds={props.seconds} className="flex-1" />
      <Controls {...props} />
    </div>
  );
}

/** The founder's pick, with the words added. On a phone the name and the timer go under the words, so neither is lost at 320 px. */
function RowB(props: BarProps) {
  const { state, seconds, narrow } = props;
  const name = state === 'long' ? LONG_NAME : CALL_NAME;
  const waiting = state === 'waiting' ? ', 1 waiting' : '';
  return (
    <div className={cn('flex min-h-12 items-center gap-2 pr-4 text-sm text-white', BAR_COLOUR[props.colour])}>
      <button type="button" aria-label={`${RETURN_WORDS}: ${name}${waiting}`} onClick={props.onReturn} className={cn('flex min-h-12 min-w-0 flex-1 items-center gap-3 pl-4 text-left hover:bg-white/10', FOCUS)}>
        <ArrowLeft className="h-6 w-6 shrink-0" aria-hidden="true" />
        <span className={cn('flex min-w-0 flex-1', narrow ? 'flex-col' : 'items-center gap-4')}>
          <span className="shrink-0 whitespace-nowrap font-semibold">{RETURN_WORDS}</span>
          <Title state={state} seconds={seconds} className={narrow ? 'text-xs' : 'font-normal'} />
        </span>
      </button>
      <Controls {...props} />
    </div>
  );
}

/** The grey bar of a call that ended or was lost while away; its words stay as today. */
function EndedRow({ lost, onReturn, onDismiss }: { lost: boolean; onReturn: () => void; onDismiss: () => void }) {
  return (
    <div className="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-zinc-100 px-4 py-1 text-sm text-foreground">
      <p className="min-w-0 flex-1">
        <span className="font-medium">{CALL_NAME}: </span>
        {lost ? 'The call connection was lost.' : 'This call has ended.'}
      </p>
      {lost && <button type="button" onClick={onReturn} className="min-h-10 rounded-md bg-blue-600 px-4 font-medium text-white hover:bg-blue-700">Rejoin</button>}
      <button type="button" onClick={onDismiss} className="min-h-10 rounded-md px-4 font-medium hover:bg-zinc-200">OK</button>
    </div>
  );
}

export function MockCallBar(props: BarProps) {
  const { state, version } = props;
  let row: ReactNode;
  if (state === 'lost' || state === 'ended') row = <EndedRow lost={state === 'lost'} onReturn={props.onReturn} onDismiss={props.onDismiss} />;
  else if (version === 'today') row = <TodayRow {...props} />;
  else if (version === 'b') row = <RowB {...props} />;
  else row = <RowA {...props} />;
  return (
    <div data-testid={`bar-${version}`} className="shrink-0">
      {row}
      {state === 'transcribing' && <p className="border-b bg-zinc-50 px-4 py-1.5 text-sm text-muted-foreground">{CALL_NAME} is transcribing</p>}
    </div>
  );
}
