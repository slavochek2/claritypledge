/**
 * @file RoomTopBar.tsx
 * @description P1857 (D1, D14): one top bar for every kind of call, over the stage.
 * - Phone: minimise, then one wide button with the people count and the time that opens People. While a sheet covers the
 *   round, that button says where the round stands and brings it back.
 * - Desktop: minimise, time, name and the host's (i) on the left; faces and the count on the right.
 * The call's labels (Transcribing, Recording) sit at the right; on a phone their full size takes a line of its own below.
 */
import type { ReactNode } from 'react';
import { ChevronDown, Users } from 'lucide-react';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import type { CallContextValue } from '@/app/contexts/call-context';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { LiveSessionAnnouncer } from '@/app/components/session/LiveSessionText';
import { CALL_SCREEN_COPY, transcribingEveryoneLine } from '@/app/pages/chat/call/call-screen-copy';
import { MeetingDetailsButton } from '@/app/pages/chat/meeting/MeetingCallExtras';
import { MeetingWaitingChip } from '@/app/pages/chat/meeting/MeetingWaitingChip';
import { CallActivityLabels } from '../CallActivityLabels';
import { LiveLine } from '../call-top-buttons';
import type { ScreenModel } from '../call-screen-model';
import type { useCallTranscribe } from '../use-call-transcribe';
import type { PeopleWiring } from '../use-call-screen-actions';

const ROUND = 'pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-black/45 text-white hover:bg-black/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';
const PILL = 'pointer-events-auto flex h-11 min-w-0 items-center gap-1.5 rounded-full text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';

function PeoplePill({ model, people, isDesktop, faces }: { model: ScreenModel; people: PeopleWiring; isDesktop: boolean; faces: CallContextValue['call']['tiles'] }) {
  const count = people.list.length;
  const label = people.open ? CALL_SCREEN_COPY.closePeople : CALL_SCREEN_COPY.peopleInCall(count);
  return (
    <button type="button" data-testid="call-people" aria-label={label} aria-expanded={people.open} title={label} onClick={people.toggle} className={cn(PILL, 'bg-black/45 text-white hover:bg-black/60', isDesktop ? 'shrink-0 pl-1.5 pr-3' : 'flex-1 justify-center px-3')}>
      {isDesktop
        ? <span className="flex -space-x-2" aria-hidden="true">{faces.slice(0, 3).map((t) => <span key={t.identity} className="rounded-full ring-2 ring-neutral-900"><PersonAvatar person={{ name: t.name, hasPledged: false }} size="sm" /></span>)}</span>
        : <Users size={14} className="shrink-0" aria-hidden="true" />}
      <span className="shrink-0 tabular-nums">{count}</span>
      {!isDesktop && <span className="truncate tabular-nums" data-testid="call-screen-status"> · {model.status}</span>}
    </button>
  );
}

function Title({ model }: { model: ScreenModel }) {
  return (
    <div data-testid="call-title" className="flex min-w-0 items-center gap-3 rounded-full bg-black/45 px-4 text-base text-white">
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
  if (!onClick) return null;
  return <button type="button" data-testid="call-minimise" aria-label={CALL_SCREEN_COPY.minimise} title={CALL_SCREEN_COPY.minimise} onClick={onClick} className={ROUND}><ChevronDown size={20} aria-hidden="true" /></button>;
}

interface Round { word: string; onReturn: () => void }

/** The way back to your covered round, or on a phone the people and the time. */
function Middle({ model, people, tiles, isDesktop, inCall, round }: {
  model: ScreenModel; people: PeopleWiring; tiles: CallContextValue['call']['tiles']; isDesktop: boolean; inCall: boolean; round: Round | null;
}) {
  if (round) return <button type="button" data-testid="top-round" onClick={round.onReturn} className={cn(PILL, 'flex-1 justify-center bg-white px-3 font-semibold text-blue-700')}><span className="truncate">{round.word}</span></button>;
  if (isDesktop) return null;
  if (inCall) return <PeoplePill model={model} people={people} isDesktop={false} faces={tiles} />;
  return <span data-testid="call-screen-status" className={cn(PILL, 'flex-1 justify-center bg-black/45 px-3 text-white')}><span className="truncate">{[model.name, model.status].filter(Boolean).join(' · ')}</span></span>;
}

export function RoomTopBar({ model, header, tr, barVisible, minimise, people, tiles, recording, isDesktop, inCall, round, inRound }: {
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
  /** Your round, while a phone's sheet covers it. */
  round: Round | null;
  /** You are asked, or in a round. */
  inRound: boolean;
}) {
  const { roomId, endMyCapture } = useRoomCapture();
  const stopOther = roomId ? () => endMyCapture(roomId, { stop: true }) : undefined;
  const labels: ReactNode = (
    <CallActivityLabels recording={recording} transcribe={tr.transcribe ?? null} barVisible={barVisible} onOpenRoom={minimise} onStopTranscribing={tr.transcribe?.on ? tr.transcribe.stop : stopOther} below={isDesktop ? undefined : tr.otherName ? 'join-line' : 'bar'} />
  );
  const details = <MeetingDetailsButton conversationId={model.conversationId} chat={model.chat} />;
  return (
    <div data-testid="call-top-row" className={cn('pointer-events-none absolute inset-x-0 top-0 z-30 px-2', header)}>
      <LiveSessionAnnouncer name={tr.otherName} line={transcribingEveryoneLine} />
      <div className="flex items-center gap-2">
        <MinimiseRound onClick={minimise} />
        {isDesktop && <Title model={model} />}
        {!isDesktop && <h2 className="sr-only" data-testid="call-screen-name">{model.name}</h2>}
        <Middle model={model} people={people} tiles={tiles} isDesktop={isDesktop} inCall={inCall} round={round} />
        <span className="pointer-events-auto empty:hidden">{details}</span>
        {isDesktop && tr.otherName && <div className="pointer-events-auto ml-auto min-w-0 shrink rounded-full bg-black/45 px-3"><LiveLine name={tr.otherName} onJoin={tr.transcribe?.start} starting={tr.transcribe?.starting} quiet={inRound} /></div>}
        <div className={cn('flex shrink-0 items-center gap-2', !tr.otherName && 'ml-auto')}>
          {labels}
          <span className="pointer-events-auto empty:hidden"><MeetingWaitingChip /></span>
          {isDesktop && inCall && <PeoplePill model={model} people={people} isDesktop faces={tiles} />}
        </div>
      </div>
      {!isDesktop && tr.otherName && <div className="pointer-events-auto mt-1 w-fit max-w-full rounded-full bg-black/60 px-3"><LiveLine name={tr.otherName} onJoin={tr.transcribe?.start} starting={tr.transcribe?.starting} quiet={inRound} /></div>}
    </div>
  );
}
