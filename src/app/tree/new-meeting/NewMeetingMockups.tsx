/**
 * @file NewMeetingMockups.tsx
 * @description P1748 placement question: where "New meeting" sits on the Chats screen without a new nav tab.
 * Four options as clickable phone frames, side by side. DEV-gated at /tree/new-meeting. Mock data only, no network.
 * ?w=320 shows the narrowest phone width. Each frame: press the entry → menu → "Start a meeting now" or "Get a link for later".
 * [FOUNDER DECISION: the placement, and every label (all agent-proposed placeholders).]
 */
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, QrCode, Video } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ChatsScreen, HeaderButton, NewMessageDialog } from './mock-chats';
import { LinkForLater, MeetingMenu, MeetingReady } from './mock-screens';

type Step = 'list' | 'menu' | 'dialog' | 'ready' | 'later';
type OptionId = 'a' | 'b' | 'c' | 'd';

interface Option { id: OptionId; name: string; how: string; good: string; cost: string }

const OPTIONS: Option[] = [
  { id: 'a', name: 'A. Camera button replaces My code', how: 'Search · camera · +. My code moves into + (it is already there as the first row).', good: 'One tap to a meeting, always visible; the header keeps two buttons.', cost: 'My code takes two taps instead of one (it is shown to people in person).' },
  { id: 'b', name: 'B. Camera button added', how: 'Search · My code · camera · +. Nothing moves.', good: 'One tap, and My code stays one tap.', cost: 'Three buttons: the search field gets narrow on small phones (try 320).' },
  { id: 'c', name: 'C. + becomes "New"', how: 'Search · My code · +. The + opens a menu: New message, Start a meeting now, Get a link for later.', good: 'No new button; like Meet\'s "New".', cost: 'New message, the common action, takes two taps instead of one.' },
  { id: 'd', name: 'D. A row inside New message', how: 'Search · My code · +. The New message page gets a "New meeting" row above My code.', good: 'Header unchanged.', cost: 'Hidden: a person looking for meetings would not look under "New message".' },
];

function Frame({ option, width }: { option: Option; width: number }) {
  const [step, setStep] = useState<Step>('list');
  const toList = () => setStep('list');
  // In D the menu opens from the dialog's "New meeting" row, so it sits under that row instead of under the header.
  const menu = (onMessage?: () => void) => (
    <div className={cn('absolute inset-x-0 bottom-0 z-30', option.id === 'd' ? 'top-[112px]' : 'top-0')}>
      <MeetingMenu onNow={() => setStep('ready')} onLater={() => setStep('later')} onClose={option.id === 'd' ? () => setStep('dialog') : toList} onMessage={onMessage} />
    </div>
  );
  const camera = <HeaderButton label="New meeting" onClick={() => setStep('menu')}><Video className="h-5 w-5" aria-hidden="true" /></HeaderButton>;
  const myCode = <HeaderButton label="My code"><QrCode className="h-5 w-5" aria-hidden="true" /></HeaderButton>;
  const plusOpens = option.id === 'c' ? 'menu' : 'dialog';
  const plus = <HeaderButton label={option.id === 'c' ? 'New' : 'New message'} onClick={() => setStep(plusOpens)}><Plus className="h-5 w-5" aria-hidden="true" /></HeaderButton>;
  const buttons: Record<OptionId, ReactNode> = { a: <>{camera}{plus}</>, b: <>{myCode}{camera}{plus}</>, c: <>{myCode}{plus}</>, d: <>{myCode}{plus}</> };

  return (
    <div className="relative shrink-0 overflow-hidden rounded-[28px] border-4 border-zinc-800 shadow-md" style={{ width, height: 680 }} data-testid={`frame-${option.id}`}>
      <ChatsScreen buttons={buttons[option.id]}>
        {(step === 'dialog' || (option.id === 'd' && step === 'menu')) && (
          <NewMessageDialog withMeetingRow={option.id === 'd'} onMeeting={() => setStep('menu')} onClose={toList} />
        )}
        {step === 'menu' && menu(option.id === 'c' ? () => setStep('dialog') : undefined)}
        {step === 'ready' && <MeetingReady onLeave={toList} />}
        {step === 'later' && <LinkForLater onClose={toList} />}
      </ChatsScreen>
    </div>
  );
}

export function NewMeetingMockups() {
  const [params, setParams] = useSearchParams();
  const width = params.get('w') === '320' ? 320 : 375;
  return (
    <main className="mx-auto max-w-[1700px] px-6 py-8">
      <h1 className="text-2xl font-semibold">Where does "New meeting" go? (P1748)</h1>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
        No new tab: a meeting is a chat, so it is started from Chats and lives in the chat list. Four places for the button.
        Press the camera, the + or the row in each phone, then "Start a meeting now" or "Get a link for later". Mock only.
      </p>
      <div className="mt-4 flex gap-2" role="group" aria-label="Phone width">
        {[375, 320].map((w) => (
          <button
            key={w}
            type="button"
            aria-pressed={width === w}
            onClick={() => setParams(w === 320 ? { w: '320' } : {})}
            className={cn('min-h-11 rounded-full border px-4 text-sm font-medium', width === w ? 'border-blue-600 bg-blue-600 text-white' : 'border-blue-600 bg-blue-50 text-blue-700')}
          >
            {w}px phone
          </button>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap gap-8">
        {OPTIONS.map((o) => (
          <section key={o.id} className="flex flex-col gap-3" style={{ width: Math.max(width, 340) }}>
            <div className="min-h-[170px]">
              <h2 className="text-base font-semibold">{o.name}</h2>
              <p className="mt-1 text-sm">{o.how}</p>
              <p className="mt-1 text-sm">+ {o.good}</p>
              <p className="mt-1 text-sm text-muted-foreground">− {o.cost}</p>
            </div>
            <Frame key={`${o.id}-${width}`} option={o} width={width} />
          </section>
        ))}
      </div>
    </main>
  );
}
