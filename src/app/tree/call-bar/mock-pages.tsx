/**
 * @file mock-pages.tsx
 * @description P1863 stage 1: simple drawings of the five kinds of page the call bar sits on, and of the call screen it
 * returns to. `bar` is placed where the page would draw it. Fake content, no network.
 */
import type { ReactNode } from 'react';
import { ArrowLeft, Calendar, Menu, MessageCircle, Minimize2, Send, User, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CALL_NAME, LONG_NAME, type PageKind } from './call-bar-options';

interface PageProps { bar: ReactNode; narrow: boolean }

/** The navigation around a page: a top line on a phone, a sidebar on a desktop. */
function Shell({ bar, narrow, children }: PageProps & { children: ReactNode }) {
  if (narrow) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex h-14 shrink-0 items-center justify-between border-b px-4 text-sm font-semibold">Clarity<Menu className="h-5 w-5" aria-hidden="true" /></div>
        {bar}
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </div>
    );
  }
  return (
    <div className="flex h-full">
      <div className="w-[248px] shrink-0 space-y-5 border-r bg-zinc-50 p-5 text-sm">
        <p className="text-base font-semibold">Clarity</p>
        <p className="flex items-center gap-2"><MessageCircle className="h-4 w-4" aria-hidden="true" />Chats</p>
        <p className="flex items-center gap-2"><Calendar className="h-4 w-4" aria-hidden="true" />Events</p>
        <p className="flex items-center gap-2"><User className="h-4 w-4" aria-hidden="true" />Me</p>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        {bar}
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </div>
    </div>
  );
}

const MESSAGES = [
  { mine: false, text: 'Here is the link I mentioned.' },
  { mine: true, text: 'Thanks, opening it now.' },
  { mine: false, text: 'Tell me what you think when you are back.' },
  { mine: true, text: 'One minute.' },
];

function ChatPage(props: PageProps) {
  return (
    <Shell {...props}>
      <p className="shrink-0 border-b px-4 py-3 text-sm font-semibold">Sample Contact</p>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-sm">
        {MESSAGES.map((m) => <p key={m.text} className={cn('w-fit max-w-[75%] rounded-2xl px-3 py-2', m.mine ? 'ml-auto bg-blue-100' : 'bg-zinc-100')}>{m.text}</p>)}
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t p-3 text-sm text-muted-foreground">
        <span className="flex-1 rounded-full border px-4 py-2.5">Message</span>
        <Send className="h-5 w-5 text-blue-600" aria-hidden="true" />
      </div>
    </Shell>
  );
}

/** `shortBar`: today the bar stops at the width of this page's text column. */
function RoomPage({ bar, narrow, shortBar }: PageProps & { shortBar: boolean }) {
  return (
    <Shell narrow={narrow} bar={shortBar ? null : bar}>
      <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col">
        {shortBar && bar}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 text-sm">
          <p className="flex items-center gap-2 font-medium"><ArrowLeft className="h-4 w-4" aria-hidden="true" />Transcribe room</p>
          <p><span className="font-semibold">Speaker 1 </span>I think we should begin with the second question.</p>
          <p><span className="font-semibold">Speaker 2 </span>So you want to leave the first one for later?</p>
          <p><span className="font-semibold">Speaker 1 </span>Yes, until everyone has read it.</p>
        </div>
        <div className="flex shrink-0 gap-2 p-4">
          <span className="flex-1 rounded-md border border-blue-600 bg-blue-50 py-2.5 text-center text-sm font-medium text-blue-700">Pause</span>
          <span className="flex-1 rounded-md bg-blue-600 py-2.5 text-center text-sm font-medium text-white">Stop</span>
        </div>
      </div>
    </Shell>
  );
}

function LivePage({ bar }: PageProps) {
  return (
    <div className="flex h-full flex-col">
      {bar}
      <div className="mx-auto flex min-h-0 w-full max-w-xl flex-1 flex-col justify-center gap-5 p-6 text-center">
        <p className="text-sm text-muted-foreground">Live session</p>
        <p className="text-lg font-semibold">How well do you understand what was said?</p>
        <div className="h-2 rounded-full bg-zinc-200"><div className="h-2 w-2/3 rounded-full bg-blue-600" /></div>
        <p className="text-sm">7 of 10</p>
      </div>
      <div className="shrink-0 border-t p-4"><p className="mx-auto max-w-xl rounded-md bg-blue-600 py-3 text-center text-sm font-medium text-white">Send my rating</p></div>
    </div>
  );
}

function PrinciplePage({ bar }: PageProps) {
  return (
    <div className="flex h-full flex-col">
      {bar}
      <div className="mx-auto min-h-0 w-full max-w-xl flex-1 space-y-4 overflow-y-auto p-6 text-sm">
        <p className="text-lg font-semibold">Clarity Meeting Principle</p>
        <p>Sample text of the principle. People in this call can accept it or leave it.</p>
        <p className="font-semibold">Accepted (2)</p>
        <p>Test Person</p>
        <p>Sample Contact</p>
      </div>
    </div>
  );
}

function OrdinaryPage(props: PageProps) {
  return (
    <Shell {...props}>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6 text-sm">
        <p className="text-xl font-semibold">Events</p>
        {['Sample walk', 'Sample reading evening', 'Sample practice session'].map((t) => (
          <div key={t} className="rounded-lg border p-4"><p className="font-medium">{t}</p><p className="text-muted-foreground">Saturday, 10:00</p></div>
        ))}
      </div>
    </Shell>
  );
}

export function MockPage({ kind, shortBar, ...props }: PageProps & { kind: PageKind; shortBar: boolean }) {
  if (kind === 'chat') return <ChatPage {...props} />;
  if (kind === 'room') return <RoomPage {...props} shortBar={shortBar} />;
  if (kind === 'live') return <LivePage {...props} />;
  if (kind === 'principle') return <PrinciplePage {...props} />;
  return <OrdinaryPage {...props} />;
}

/** What the bar returns to. `people`: someone waits to be let in, so it opens on People. */
export function MockCallScreen({ people, long, onMinimise }: { people: boolean; long: boolean; onMinimise: () => void }) {
  return (
    <div className="flex h-full flex-col bg-zinc-900 p-4 text-sm text-white" data-testid="call-screen">
      <button type="button" onClick={onMinimise} className="flex h-11 w-fit items-center gap-2 rounded-md bg-white/15 px-3 font-medium hover:bg-white/25">
        <Minimize2 className="h-4 w-4" aria-hidden="true" />Leave the call screen again
      </button>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center">
        <Face size="h-24 w-24 text-2xl" />
        <p className="text-lg font-semibold">{long ? LONG_NAME : CALL_NAME}</p>
        <p>You are back in the call.</p>
        {people && <p className="rounded-md bg-white/15 px-3 py-2">People is open: Guest Example is waiting to be let in.</p>}
      </div>
    </div>
  );
}

function Face({ size }: { size: string }) {
  return <span className={cn('flex items-center justify-center rounded-full bg-blue-600 font-semibold text-white', size)} aria-hidden="true">TP</span>;
}

/** Version C on a desktop: the other person's picture, above the page's bottom controls. */
export function SmallPicture({ onReturn, onHide }: { onReturn: () => void; onHide: () => void }) {
  return (
    <div className="absolute bottom-24 right-5 z-10 h-36 w-60 overflow-hidden rounded-lg bg-zinc-800 shadow-xl" data-testid="small-picture">
      <button type="button" aria-label="Return to call" onClick={onReturn} className="flex h-full w-full flex-col items-center justify-center gap-2 text-white hover:bg-zinc-700">
        <Face size="h-14 w-14 text-lg" />
        <span className="flex items-center gap-1.5 text-sm font-medium"><ArrowLeft className="h-4 w-4" aria-hidden="true" />Return to call</span>
      </button>
      <button type="button" aria-label="Hide the picture" onClick={onHide} className="absolute right-0 top-0 flex h-10 w-10 items-center justify-center text-white"><X className="h-4 w-4" aria-hidden="true" /></button>
    </div>
  );
}
