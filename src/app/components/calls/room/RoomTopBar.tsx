/**
 * @file RoomTopBar.tsx
 * @description P1857 (D1, D14): one top bar for every kind of call, over the stage.
 * - Phone: minimise, then one wide button with the people count and the time that opens People; the time
 *   stays there in every state (D73).
 * - Desktop: minimise, time, name and the host's (i) on the left; faces and the count on the right.
 * The call's labels (Transcribing, Recording) sit at the right on a desktop. On a phone the transcription is a small mark
 * right beside the time, never a label over the pictures (round 7, D103); a recording's countdown still takes a line below.
 * P1908: while breakout rooms are open the room's part stands beside the people's, with the time left; on a phone it takes the
 * place of the call's own running time.
 * P1909: while a phone's controls are hidden (`bare`) the buttons are not drawn; the marks and the Join line move to the top
 * edge, in one row.
 */
import { useLanguage } from '@/i18n/use-language';
import type { ReactNode } from 'react';
import { ChevronDown, MicOff, Users, WifiOff } from 'lucide-react';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import type { CallContextValue } from '@/app/contexts/call-context';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { LiveSessionAnnouncer } from '@/app/components/session/LiveSessionText';
import { CALL_SCREEN_COPY, transcribingEveryoneLine } from '@/app/pages/chat/call/call-screen-copy';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { MeetingDetailsButton } from '@/app/pages/chat/meeting/MeetingCallExtras';
import { MeetingWaitingChip } from '@/app/pages/chat/meeting/MeetingWaitingChip';
import { CallActivityLabels } from '../CallActivityLabels';
import { LiveLine } from '../call-top-buttons';
import type { ScreenModel } from '../call-screen-model';
import type { useCallTranscribe } from '../use-call-transcribe';
import type { PeopleWiring } from '../use-call-screen-actions';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { RoomsPill } from '../breakout/RoomsPill';
import type { RoomSheets } from './use-room-sheets';
import { LEVEL_WITH_CHECK } from './room-style';

const ROUND = 'pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-black/45 text-white hover:bg-black/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';
const PILL = 'pointer-events-auto flex h-11 min-w-0 items-center gap-1.5 rounded-full text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';

/** `beside`: a phone's breakout room has the wide part, so only the count stands here; on the narrowest bar the count goes,
 *  then the button (a waiting guest's opens the same panel). */
const PEOPLE_BESIDE = { button: 'hidden shrink-0 px-3 [@container(min-width:8.5rem)]:flex', count: 'hidden [@container(min-width:10.5rem)]:inline' };

function PeoplePill({ model, people, isDesktop, faces, bare = false, beside = false }: { model: ScreenModel; people: PeopleWiring; isDesktop: boolean; faces: CallContextValue['call']['tiles']; bare?: boolean; beside?: boolean }) {
  useLanguage();
  const count = people.list.length;
  const label = people.open ? CALL_SCREEN_COPY.closePeople : CALL_SCREEN_COPY.peopleInCall(count);
  return (
    <button type="button" data-testid="call-people" aria-label={label} aria-expanded={people.open} title={label} onClick={people.toggle} className={cn(PILL, 'bg-black/45 text-white hover:bg-black/60', isDesktop ? 'shrink-0 pl-1.5 pr-3' : beside ? PEOPLE_BESIDE.button : 'flex-1 justify-center px-3', bare && 'hidden')}>
      {isDesktop
        ? <span className="flex -space-x-2" aria-hidden="true">{faces.slice(0, 3).map((t) => <span key={t.identity} className="rounded-full ring-2 ring-neutral-900"><PersonAvatar person={{ name: t.name, hasPledged: false }} size="sm" /></span>)}</span>
        : <Users size={14} className="shrink-0" aria-hidden="true" />}
      <span className={cn('shrink-0 tabular-nums', beside && PEOPLE_BESIDE.count)}>{count}</span>
      {!isDesktop && !beside && <span className="truncate tabular-nums" data-testid="call-screen-status"> · {model.status}</span>}
    </button>
  );
}

/** A desktop's bar while breakout rooms are open holds more than fits beside an open panel. First the call's name gives way (its
 *  time stays), then who started the transcription, then the room's name; on the narrowest, words that have an icon. */
const TIGHT = {
  row: '[container-type:inline-size]',
  title: 'min-w-[7.5rem] [flex-shrink:9999] [@container(max-width:43rem)]:min-w-0 [@container(max-width:43rem)]:shrink-0 [@container(max-width:43rem)]:[&>*:not(:first-child)]:sr-only',
  group: 'min-w-0',
  labels: 'min-w-[5.25rem] [flex-shrink:9999]',
  rooms: 'min-w-[7rem]',
} as const;
const ROOMY = { row: '', title: 'min-w-0', group: 'shrink-0', labels: '' } as const;

function Title({ model, className }: { model: ScreenModel; className: string }) {
  return (
    <div data-testid="call-title" className={cn('flex items-center gap-3 rounded-full bg-black/45 px-4 text-base text-white', className)}>
      {model.status && (
        <>
          <p data-testid="call-screen-status" className="shrink-0 tabular-nums">{model.status}</p>
          <span aria-hidden="true" className="h-5 w-px shrink-0 bg-white/40" />
        </>
      )}
      <h2 data-testid="call-screen-name" className="flex h-11 min-w-0 items-center font-medium"><span className="truncate">{model.name}</span></h2>
    </div>
  );
}

/** P1809 D11: `onClick` null (a guest's call) means no way out of the call screen, so no button. */
function MinimiseRound({ onClick }: { onClick: (() => void) | null }) {
  useLanguage();
  if (!onClick) return null;
  return <button type="button" data-testid="call-minimise" aria-label={CALL_SCREEN_COPY.minimise} title={CALL_SCREEN_COPY.minimise} onClick={onClick} className={ROUND}><ChevronDown size={20} aria-hidden="true" /></button>;
}

/** P1908: the breakout rooms, the sheet that lists them, and that the connection is lost. */
export interface RoomsWiring { b: Breakouts | undefined; sheets: RoomSheets; reconnecting: boolean }

/** While rooms are open. On a desktop a lost connection stands beside the call's name already. */
function roomsPartOf(rooms: RoomsWiring | undefined, inCall: boolean, isDesktop: boolean, status: string): ReactNode {
  if (!inCall || !rooms?.b?.open) return null;
  return <RoomsPill b={rooms.b} sheets={rooms.sheets} reconnecting={rooms.reconnecting && !isDesktop ? status : null} isDesktop={isDesktop} className={cn(PILL, isDesktop && TIGHT.rooms)} />;
}

/** On a phone, the people and the time; while breakout rooms are open, the room and its people. */
function Middle({ model, people, tiles, isDesktop, inCall, bare, rooms }: {
  model: ScreenModel; people: PeopleWiring; tiles: CallContextValue['call']['tiles']; isDesktop: boolean; inCall: boolean; bare: boolean; rooms: ReactNode;
}) {
  if (isDesktop) return null;
  if (inCall && rooms) return <div className={cn('flex min-w-0 flex-1 gap-2 [container-type:inline-size]', bare && 'hidden')}>{rooms}<PeoplePill model={model} people={people} isDesktop={false} faces={tiles} beside /></div>;
  if (inCall) return <PeoplePill model={model} people={people} isDesktop={false} faces={tiles} bare={bare} />;
  return <span data-testid="call-screen-status" className={cn(PILL, 'flex-1 justify-center bg-black/45 px-3 text-white', bare && 'hidden')}><span className="truncate">{[model.name, model.status].filter(Boolean).join(' · ')}</span></span>;
}

/** P1957: the connection is lost while the controls are hidden, so the words that stand in the bar otherwise stand here. A
 *  one-on-one's model calls it connecting: everyone else's picture is gone until you are back (inCallModel). */
function LostMark({ model, rooms, bare }: { model: ScreenModel; rooms: RoomsWiring | undefined; bare?: BareBar }) {
  useLanguage();
  if (!bare) return null;
  if (!rooms?.reconnecting && model.mode !== 'connecting') return null;
  return (
    <span role="status" data-testid="call-lost-mark" data-top-mark className={cn('flex h-11 shrink-0 items-center', LEVEL_WITH_CHECK)}>
      <span className="flex h-5 items-center gap-1 rounded-full bg-black/55 px-2 text-xs text-white"><WifiOff size={12} aria-hidden="true" />{rooms?.reconnecting ? CALL_SCREEN_COPY.reconnecting : model.status}</span>
    </span>
  );
}

/** While the controls are hidden (P1909). `show` brings them back; `ownMuted`: your muted mark stands here. */
export interface BareBar { show: () => void; ownMuted: boolean }

/** Your muted mark at the top, when the pictures on the screen carry none (P1909). Not a button: a tap on it is a tap on the
 *  picture under it. */
function OwnMutedMark({ bare }: { bare?: BareBar }) {
  useLanguage();
  if (!bare?.ownMuted) return null;
  return (
    <span role="img" data-testid="call-own-muted" data-top-mark aria-label={ROOM_CALL_COPY.mutedMark} title={ROOM_CALL_COPY.mutedMark} className={cn('flex h-11 shrink-0 items-center', LEVEL_WITH_CHECK)}>
      <span className="rounded-md bg-black/55 p-0.5 text-white"><MicOff size={16} aria-hidden="true" /></span>
    </span>
  );
}

/** The row, and the box of the parts that hide: never unmounted, and with the controls shown they stand in the row themselves. */
const BAR = {
  shown: { frame: '', row: 'items-center', hides: 'contents' },
  bare: { frame: 'flex flex-row-reverse items-start justify-between gap-2', row: 'shrink-0 items-start', hides: 'hidden' },
};

/** On a phone, who else transcribes, and Join: its own line, or beside the marks while the controls are hidden. */
function PhoneJoinLine({ tr, bare }: { tr: ReturnType<typeof useCallTranscribe>; bare: boolean }) {
  if (!tr.otherName) return null;
  return <div className={cn('pointer-events-auto w-fit max-w-full rounded-full bg-black/60 px-3', bare ? 'min-w-0 [&>*]:mt-0' : 'mt-1')}><LiveLine name={tr.otherName} onJoin={tr.onJoin} starting={tr.transcribe?.starting} /></div>;
}

function DesktopJoinLine({ tr }: { tr: ReturnType<typeof useCallTranscribe> }) {
  if (!tr.otherName) return null;
  return <div className="pointer-events-auto ml-auto min-w-0 shrink rounded-full bg-black/45 px-3"><LiveLine name={tr.otherName} onJoin={tr.onJoin} starting={tr.transcribe?.starting} /></div>;
}

export function RoomTopBar({ model, header, tr, barVisible, minimise, people, tiles, recording, isDesktop, inCall, bare, rooms }: {
  model: ScreenModel;
  /** Safe-area padding at the top, from the screen. */
  header: string;
  tr: ReturnType<typeof useCallTranscribe>;
  barVisible: boolean;
  /** null for a guest (P1809 D11): no Minimise. */
  minimise: (() => void) | null;
  people: PeopleWiring;
  tiles: CallContextValue['call']['tiles'];
  recording: CallContextValue['recording'];
  isDesktop: boolean;
  inCall: boolean;
  bare?: BareBar;
  rooms?: RoomsWiring;
}) {
  useLanguage();
  const { roomId, endMyCapture } = useRoomCapture();
  const stopOther = roomId ? () => endMyCapture(roomId, { stop: true }) : undefined;
  const labels: ReactNode = (
    <CallActivityLabels recording={recording} transcribe={tr.transcribe ?? null} barVisible={barVisible} onOpenRoom={minimise} onStopTranscribing={tr.transcribe?.on ? tr.transcribe.stop : stopOther} below={isDesktop ? undefined : tr.otherName ? 'join-line' : 'bar'} markOnly={!isDesktop} onShowControls={bare?.show} />
  );
  const details = <MeetingDetailsButton conversationId={model.conversationId} chat={model.chat} />;
  const bar = bare ? BAR.bare : BAR.shown;
  const roomsPart = roomsPartOf(rooms, inCall, isDesktop, model.status);
  const fit = isDesktop && roomsPart ? TIGHT : ROOMY;
  return (
    <div data-testid="call-top-row" className={cn('pointer-events-none absolute inset-x-0 top-0 z-30 px-2', header, bar.frame)}>
      <LiveSessionAnnouncer name={tr.otherName} line={transcribingEveryoneLine} />
      <div className={cn('flex gap-2', bar.row, fit.row)}>
        <div className={bar.hides}>
          <MinimiseRound onClick={minimise} />
          {isDesktop && <Title model={model} className={fit.title} />}
        </div>
        {!isDesktop && <h2 className="sr-only" data-testid="call-screen-name">{model.name}</h2>}
        <Middle model={model} people={people} tiles={tiles} isDesktop={isDesktop} inCall={inCall} bare={bare !== undefined} rooms={roomsPart} />
        <LostMark model={model} rooms={rooms} bare={bare} />
        <OwnMutedMark bare={bare} />
        {!isDesktop && labels}
        <div className={bar.hides}>
          <span className="pointer-events-auto shrink-0 empty:hidden">{details}</span>
          {isDesktop && <DesktopJoinLine tr={tr} />}
          <div className={cn('flex items-center gap-2', fit.group, !tr.otherName && 'ml-auto')}>
            {isDesktop && <div className={cn('flex justify-end empty:hidden', fit.labels)}>{labels}</div>}
            <span className="pointer-events-auto shrink-0 empty:hidden"><MeetingWaitingChip /></span>
            {isDesktop && inCall && <>{roomsPart}<PeoplePill model={model} people={people} isDesktop faces={tiles} /></>}
          </div>
        </div>
      </div>
      {!isDesktop && <PhoneJoinLine tr={tr} bare={bare !== undefined} />}
    </div>
  );
}
