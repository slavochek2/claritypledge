/**
 * @file RoomColumn.tsx
 * @description P1857 (D1 to D4, D14, D17): the call itself, the same for every kind of call. The people, the top bar over
 * them, what has to be said, the one next step, and the call's buttons. On a phone held sideways the step stands beside the
 * people instead of under them.
 */
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { MeetingCallExtras } from '@/app/pages/chat/meeting/MeetingCallExtras';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useClarifyDraftAvailability } from '@/app/pages/chat/use-clarify-availability';
import { CallStage } from '../CallStage';
import { watcherBell } from '../call-stage-listening';
import { CallControls } from '../CallControls';
import { ClarifyOrElse } from '../CallClarifyControl';
import { useSharePhoneLayout } from '../call-share-layout';
import { CallNotices } from '../CallNotices';
import { AfterEndOffer, AfterLeaveActions } from '../AfterLeaveActions';
import type { ScreenModel } from '../call-screen-model';
import type { RoomGame } from '../use-call-listening-wiring';
import type { useCallTranscribe } from '../use-call-transcribe';
import { RoomAskPair, RoundReturnPill } from './RoomAskPair';
import { RoomStepCard } from './RoomStepCard';
import { RoomTopBar } from './RoomTopBar';
import { ownRoundReturnWord, roomStep, type RoomStep } from './room-step';
import type { RoomPanels } from './use-room-sheets';
import { askedToOptIn } from '@/app/hooks/listening-partners';

interface Props {
  ctx: CallContextValue;
  model: ScreenModel;
  userId: string;
  authors: Record<string, ChatAuthor>;
  game: RoomGame;
  tr: ReturnType<typeof useCallTranscribe>;
  panels: RoomPanels;
  isDesktop: boolean;
  inCall: boolean;
  /** Something is open beside the call (a desktop) or over it (a phone). */
  panelOpen: boolean;
  topHeader: string;
  /** `roundAway`: your own round is out of sight on a desktop, with nothing else leading back to it. */
  chat: { press: () => void; shown: boolean; roundAway: boolean };
  /** null for a guest (P1809 D11): no way out of the call screen. */
  minimise: (() => void) | null;
  /** A guest's after-call screen hides the transcription label (P1809). */
  pillGone: boolean;
  onEnd: () => void;
  onMirror: () => void;
  onReturnToRound: () => void;
  goToChat: (to: string, intent?: 'follow') => unknown;
}

/** The phone's Clarify (D16): it runs when the call is transcribed, and otherwise opens the place that offers to start. */
function PhoneStep({ step, hidden, quiet, onMirror, bell, ...p }: Pick<Props, 'game' | 'userId' | 'authors' | 'model' | 'tr' | 'onMirror' | 'isDesktop'> & { step: RoomStep; hidden: boolean; quiet: boolean; bell: ReturnType<typeof watcherBell> }) {
  const { transcribe } = p.tr;
  const clarifyOn = useClarifyDraftAvailability(Boolean(transcribe)) === true;
  const card = (onClarify?: () => void) => (
    <RoomStepCard step={step} game={p.game} userId={p.userId} authors={p.authors} conversationId={p.model.conversationId} isDesktop={p.isDesktop} hidden={hidden} quiet={quiet} onAsk={step.kind === 'idle' ? () => p.game.ask.requestToListen() : undefined} onClarify={onClarify} bell={bell} />
  );
  return <ClarifyOrElse on={transcribe?.on === true} fallback={card(clarifyOn ? onMirror : undefined)}>{({ press, pending }) => card(pending ? () => undefined : press)}</ClarifyOrElse>;
}

const PULSE: Keyframe[] = [{ boxShadow: '0 0 0 0 rgb(37 99 235 / 0.7)' }, { boxShadow: '0 0 0 10px rgb(37 99 235 / 0)' }];

/** D39: while a request to you waits, the ask (one open round per call) brings the floating card's Accept into focus.
 *  A mouse press shows no focus ring (Chrome draws it for the keyboard only), so Accept, or the card while it is still
 *  loading, also pulses twice (round 3 review). */
function focusFloatingAccept() {
  const accept = document.querySelector<HTMLElement>('[data-floating] [data-testid="listening-accept"]');
  accept?.focus();
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  (accept ?? document.querySelector<HTMLElement>('[data-floating]'))?.animate?.(PULSE, { duration: 700, iterations: 2 });
}

/** Over a desktop's tray: the ask with Transcribe or Clarify, or the way back to your round while it is out of sight. A
 *  request to you floats (D39), so the pair stays where it is, its ask leading to Accept. */
function AboveTray({ step, ownRound, game, tr, quiet, userId }: Pick<Props, 'game' | 'tr' | 'userId'> & { step: RoomStep; ownRound: { word: string; onReturn: () => void } | null; quiet: boolean }) {
  if (ownRound) return <RoundReturnPill {...ownRound} quiet={quiet} />;
  const askedOfMe = step.kind === 'round' && step.round.status === 'pending' && step.round.partnerId === userId;
  if (step.kind === 'round' && !askedOfMe) return null;
  const optedIn = !askedToOptIn(game.listening);
  // D40: not opted in, the button says "Opt in" and opens the principle; with a request to you waiting that is the
  // principle of the Accept ("Opt in and listen", D23), since a second request cannot be sent (round 3 review).
  const answer = optedIn ? focusFloatingAccept : game.ask.acceptRequest;
  const onAsk = askedOfMe ? answer : step.kind === 'idle' ? () => game.ask.requestToListen() : undefined;
  // D19: the floating card's Accept is the one filled button while a request to you waits.
  return <RoomAskPair onAsk={onAsk} busy={game.listening.busyAction !== null} quiet={quiet || askedOfMe} transcribe={tr.transcribe ?? null} optedIn={optedIn} />;
}

/** A phone's lines under the top bar, one under the other: Join, the shared screen, the activity labels (room-style.ts).
 *  The shared screen has a line only where SharedStage draws one; otherwise the picture itself is on the stage. */
function useTopLines(tr: Props['tr'], ctx: CallContextValue, inRound: boolean, isDesktop: boolean) {
  const small = useSharePhoneLayout();
  const { share } = ctx.call;
  const line = share && (share.isLocal || (small && inRound));
  return isDesktop ? undefined : cn(tr.otherName && '[--join-line:3rem]', line && '[--shared-line:3rem]');
}

export function RoomColumn(p: Props) {
  const { ctx, model, userId, game, tr, panels, isDesktop, inCall, panelOpen } = p;
  const { barVisible } = useRoomCapture();
  const { listening } = game;
  const topLines = useTopLines(tr, ctx, listening.activeRound !== null, isDesktop);
  const participantIds = ctx.call.tiles.map((t) => t.identity);
  const step = roomStep(listening, userId, participantIds);
  const nameOf = (id: string) => game.authorNames[id] ?? CALL_SCREEN_COPY.someone;
  const covered = !isDesktop && panelOpen;
  const returnWord = ownRoundReturnWord(listening, step, userId, nameOf, { away: covered || p.chat.roundAway, isDesktop });
  const ownRound = returnWord ? { word: returnWord, onReturn: p.onReturnToRound } : null;
  const said: ReactNode = (
    <div className="relative flex min-h-0 flex-col gap-1">
      <MeetingCallExtras active={inCall} conversationId={ctx.conversationId} chat={model.chat} peopleOpen={panels.people.open} />
      {(inCall || model.mode === 'ringing') && <CallNotices call={ctx.call} extra={ctx.direct.cameraRefused ? CALL_SCREEN_COPY.cameraRefused : null} planConversationId={ctx.conversationId} planUserId={userId} />}
    </div>
  );
  return (
    <div data-testid="call-column" className={cn('relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden', topLines)}>
      <div className="flex min-h-0 flex-1 flex-col [@media(max-height:500px)]:flex-row">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <RoomTopBar model={model} header={p.topHeader} tr={tr} barVisible={barVisible && !p.pillGone} minimise={p.minimise} people={panels.people} tiles={ctx.call.tiles} recording={ctx.recording} isDesktop={isDesktop} inCall={inCall} round={isDesktop ? null : ownRound} inRound={step.kind === 'round'} />
          <main className="relative min-h-0 flex-1 overflow-hidden">
            <CallStage
              model={model}
              call={ctx.call}
              preview={ctx.direct.preview}
              onOk={ctx.dismiss}
              pinnedParticipantIds={game.pinnedIds}
              listening={listening.enabled ? listening : undefined}
              userId={userId}
              authors={p.authors}
              afterEnd={<AfterEndOffer ctx={ctx} />}
              afterLeave={<AfterLeaveActions ctx={ctx} model={model} goToChat={p.goToChat} />}
              listeningExtras={listening.enabled ? { onReviewPrinciple: game.ask.reviewPrinciple, notices: game.tileNotices } : undefined}
            />
          </main>
          {said}
        </div>
        {inCall && <PhoneStep step={step} hidden={covered} quiet={panelOpen} game={game} userId={userId} authors={p.authors} model={model} tr={tr} onMirror={p.onMirror} isDesktop={isDesktop} bell={isDesktop ? watcherBell(listening, userId, participantIds.length) : null} />}
      </div>
      <div className={cn('shrink-0', isDesktop && 'pt-2')}>
        {/* D39, D43: the row keeps its height when it is empty (a round running in the panel), so the stage never resizes
            because a round started or ended. */}
        {isDesktop && inCall && (
          <div data-testid="call-above-tray" className="min-h-[3.25rem]">
            <AboveTray step={step} ownRound={ownRound} game={game} tr={tr} quiet={panelOpen} userId={userId} />
          </div>
        )}
        <CallControls
          model={model}
          ctx={ctx}
          chatOpen={p.chat.shown}
          chatDot={(model.chat?.unreadCount ?? 0) > 0}
          onChat={p.chat.press}
          onEnd={p.onEnd}
          isDesktop={isDesktop}
          moreOpen={panels.sheets.open !== null}
          onMore={() => (panels.sheets.open ? panels.sheets.close() : panels.sheets.show('more'))}
        />
      </div>
    </div>
  );
}
