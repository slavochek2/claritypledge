/**
 * @file RoomColumn.tsx
 * @description P1857 (D1 to D4, D14, D17): the call itself, the same for every kind of call. The people, the top bar and the
 * call's notices over them (D72), what has to be said, the one next step, and the call's buttons. On a phone held sideways the step stands beside the
 * people instead of under them. P1909: on a phone a tap on the pictures hides the top bar's buttons, the step and the call's
 * buttons (use-hidden-controls.ts).
 */
import { useLanguage } from '@/i18n/use-language';
import { useRef, type ReactNode, type RefObject } from 'react';
import { cn } from '@/lib/utils';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { MeetingCallExtras } from '@/app/pages/chat/meeting/MeetingCallExtras';
import { useMeetingKnock } from '@/app/pages/chat/meeting/use-waiting-popup';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useClarifyDraftAvailability } from '@/app/pages/chat/use-clarify-availability';
import { CallStage } from '../CallStage';
import { CallControls } from '../CallControls';
import { ClarifyOrElse } from '../CallClarifyControl';
import { useSharePhoneLayout } from '../call-share-layout';
import { CallNotices } from '../CallNotices';
import { AfterEndOffer, AfterLeaveActions } from '../AfterLeaveActions';
import type { ScreenModel } from '../call-screen-model';
import type { RoomGame } from '../use-call-listening-wiring';
import type { useCallTranscribe } from '../use-call-transcribe';
import { HiddenControlsContext } from './hidden-controls-context';
import { HideControlsButton } from './HideControlsButton';
import { useOneFilled } from './one-filled';
import { RoomAskPair, type AskSlot } from './RoomAskPair';
import { RoomNotices } from './RoomNotices';
import { RoomStepCard } from './RoomStepCard';
import { RoomTopBar } from './RoomTopBar';
import { RoundLine } from './RoundLine';
import { ROUND_LINE_SPACE, roundLineRound } from './round-line';
import { BARE_COLUMN, BARE_MARKS, PAIR_ROOM, SAID_OVER, joinLineVar } from './room-style';
import { roomStep, roundStateWord, type RoomStep } from './room-step';
import type { RoomPanels } from './use-room-sheets';
import { useHiddenControls } from './use-hidden-controls';
import { useSaidHeight } from './use-said-height';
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
  /** `roundAway`: your own round is out of sight on a desktop, with nothing else leading back to it. `choiceShown`: the
   *  choice before your request is on screen. */
  chat: { press: () => void; shown: boolean; roundAway: boolean; choiceShown?: boolean; /** Something in it is not seen yet. */ dot: boolean };
  /** null for a guest (P1809 D11): no way out of the call screen. */
  minimise: (() => void) | null;
  /** A guest's after-call screen hides the transcription label (P1809). */
  pillGone: boolean;
  onEnd: () => void;
  onMirror: () => void;
  onReturnToRound: () => void;
  goToChat: (to: string, intent?: 'follow') => unknown;
}

/** D114: Clarify with no live text yet starts it and opens Your Mirror, which says how it goes. D128: whoever would start it
 *  for the call is asked first; Cancel starts and opens nothing. */
function clarifyFirst(tr: Props['tr'], onMirror: () => void) {
  return () => {
    const t = tr.transcribe;
    if (t && !t.on && !t.starting && !t.held) t.askStart(onMirror);
    else onMirror();
  };
}

/** The phone's Clarify (D16): it runs when the call is transcribed, and otherwise asks to start that first (D114, D128). A request to you
 *  leaves the card as it was; its ask leads to the notice's Accept (D39, D72). */
function PhoneStep({ step, hidden, onMirror, askAway, ...p }: Pick<Props, 'game' | 'userId' | 'authors' | 'model' | 'tr' | 'onMirror'> & { step: RoomStep; hidden: boolean; askAway: boolean }) {
  const { transcribe } = p.tr;
  const clarifyOn = useClarifyDraftAvailability(Boolean(transcribe)) === true;
  const card = (onClarify?: () => void) => (
    <RoomStepCard step={step} game={p.game} userId={p.userId} authors={p.authors} conversationId={p.model.conversationId} hidden={hidden} onAsk={askOf(step, p.game, askAway)} keepAskPlace={askAway} onClarify={onClarify} />
  );
  return <ClarifyOrElse on={transcribe?.on === true} onNoWords={onMirror} fallback={card(clarifyOn ? clarifyFirst(p.tr, onMirror) : undefined)}>{({ press, pending }) => card(pending ? () => undefined : press)}</ClarifyOrElse>;
}

/** Only with nothing running, and not while something else needs an answer first (`away`: a request to you, round 7, D92; a
 *  guest who wants to join, or your own open choice, round 9, D110). */
function askOf(step: RoomStep, game: RoomGame, away: boolean): (() => void) | undefined {
  return step.kind === 'idle' && !away ? () => game.ask.requestToListen() : undefined;
}

/** D78: alone in the call, or no listening in it: one button, in the middle. */
const nobodyToAsk = (step: RoomStep) => step.kind === 'alone' || step.kind === 'off';

/** What stands beside Clarify above a desktop's tray (D69). */
function slotOf(step: RoomStep, p: Pick<Props, 'game' | 'userId' | 'chat' | 'onReturnToRound'>, askAway: boolean): AskSlot {
  const { listening } = p.game;
  if (step.kind === 'round') return p.chat.roundAway ? { kind: 'back', state: roundStateWord(listening, step.round, p.userId), onReturn: p.onReturnToRound } : null;
  const onAsk = askOf(step, p.game, askAway);
  return onAsk ? { kind: 'ask', onAsk, optedIn: !askedToOptIn(listening), busy: listening.busyAction !== null } : null;
}

/** A phone's lines under the top bar, one under the other: Join, the shared screen, the activity labels (room-style.ts).
 *  The shared screen has a line only where SharedStage draws one; otherwise the picture itself is on the stage. */
function useTopLines(tr: Props['tr'], ctx: CallContextValue, inRound: boolean, isDesktop: boolean) {
  const small = useSharePhoneLayout();
  const { share } = ctx.call;
  const line = share && (share.isLocal || (small && inRound));
  return isDesktop ? undefined : cn(joinLineVar(Boolean(tr.otherName), isDesktop), line && '[--shared-line:3rem]');
}

/** A phone's round that is over stays on its sheet until it is closed (D74). Two others' round no longer takes the card: it
 *  has the line under the top bar (round 7, D99). */
function phoneStepOf(step: RoomStep, game: RoomGame): RoomStep {
  return game.over && step.kind !== 'round' && step.kind !== 'off' ? { kind: 'round', round: game.over.round } : step;
}

/** D82: a phone's sheet is open, or your round is on it: the host's card about the meeting steps aside. */
const phoneSheetUp = (covered: boolean, isDesktop: boolean, step: RoomStep) => covered || (!isDesktop && step.kind === 'round');

/** What has to be said under the pictures, or over them while the controls are hidden (`bare`): the meeting's own card and the
 *  call's notices. */
function RoomSaid({ bare, box, ctx, model, userId, inCall, knocking, aside }: { bare: boolean; box: RefObject<HTMLDivElement | null>; ctx: CallContextValue; model: ScreenModel; userId: string; inCall: boolean; knocking: boolean; aside: boolean }): ReactNode {
  useLanguage();
  return (
    <div ref={box} data-testid="call-said" className={bare ? SAID_OVER : 'relative flex min-h-0 flex-col gap-1'}>
      <MeetingCallExtras active={inCall} conversationId={ctx.conversationId} chat={model.chat} knocking={knocking} aside={aside} />
      {(inCall || model.mode === 'ringing') && <CallNotices call={ctx.call} extra={ctx.direct.cameraRefused ? CALL_SCREEN_COPY.cameraRefused : null} planConversationId={ctx.conversationId} planUserId={userId} />}
    </div>
  );
}

/** The column's lines under the top bar (D99's round line among them); on a phone, the room the pair's pictures keep over a
 *  round's sheet, more in a group (round 7, D102). */
function columnClass(topLines: string | undefined, roundLine: boolean, isDesktop: boolean, people: number, bare: boolean, joinLine: boolean) {
  const pairRoom = isDesktop ? undefined : people > 2 ? PAIR_ROOM.group : PAIR_ROOM.pair;
  return cn('relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden', topLines, roundLine && ROUND_LINE_SPACE, pairRoom, bare && cn(BARE_COLUMN, !joinLine && BARE_MARKS));
}

/** OK on a call that did not start or is over: a refused one is still outgoing, so it is closed there. */
const okPress = (ctx: Props['ctx'], model: ScreenModel) => (model.mode === 'refused' ? ctx.direct.closeOutgoing : ctx.dismiss);

/** P1909: what hides with a phone's controls. Not drawn, never unmounted; shown, the box is not there for the layout. */
function Hides({ away, children }: { away: boolean; children: ReactNode }) {
  return <div className={away ? 'hidden' : 'contents'}>{children}</div>;
}

export function RoomColumn(p: Props) {
  useLanguage();
  const { ctx, model, userId, game, tr, panels, isDesktop, inCall, panelOpen } = p;
  const { barVisible } = useRoomCapture();
  const { listening } = game;
  const topLines = useTopLines(tr, ctx, listening.activeRound !== null, isDesktop);
  const participantIds = ctx.call.tiles.map((t) => t.identity);
  const step = roomStep(listening, userId, participantIds);
  const covered = !isDesktop && panelOpen;
  const asked = step.kind === 'asked';
  const knock = useMeetingKnock(ctx.conversationId, model.chat, inCall, panels.people.open);
  const choiceShown = p.chat.choiceShown === true;
  const askAway = asked || knock.shown || choiceShown;
  const column = useRef<HTMLDivElement>(null);
  useOneFilled(column);
  const saidBox = useRef<HTMLDivElement>(null);
  useSaidHeight(column, saidBox, !isDesktop);
  const stage = useRef<HTMLElement>(null);
  const hideButton = useRef<HTMLButtonElement>(null);
  const controls = useHiddenControls({ ctx, model, game, userId, isDesktop, panelOpen, choiceShown, knocking: knock.shown, column, stage, button: hideButton });
  const { hidden: bare } = controls;
  // D99: two others' round, as one line under the top bar that the pictures make room for.
  const lineRound = inCall ? roundLineRound(game, userId, panelOpen) : null;
  const said = <RoomSaid bare={bare} box={saidBox} ctx={ctx} model={model} userId={userId} inCall={inCall} knocking={knock.shown} aside={phoneSheetUp(covered, isDesktop, phoneStepOf(step, game))} />;
  return (
    <HiddenControlsContext.Provider value={controls.link}>
      <div ref={column} data-testid="call-column" data-controls={bare ? 'hidden' : 'shown'} className={columnClass(topLines, lineRound !== null, isDesktop, participantIds.length, bare, tr.otherName !== null)}>
        <div className="flex min-h-0 flex-1 flex-col [@media(max-height:500px)]:flex-row">
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            <RoomTopBar model={model} header={p.topHeader} tr={tr} barVisible={barVisible && !p.pillGone} minimise={p.minimise} people={panels.people} tiles={ctx.call.tiles} recording={ctx.recording} isDesktop={isDesktop} inCall={inCall} bare={controls.bar} rooms={{ b: ctx.breakouts, sheets: panels.sheets, reconnecting: ctx.call.status === 'reconnecting' }} />
            {lineRound && <RoundLine round={lineRound} game={game} userId={userId} />}
            {/* A phone's top bar lies over the pictures: they keep its height, so the meeting card scrolls below it and can be closed. */}
            <main ref={stage} className="relative min-h-[3.75rem] flex-1 overflow-hidden lg:min-h-0 [@media(max-height:500px)]:min-h-0">
              <CallStage
                model={model}
                call={ctx.call}
                preview={ctx.direct.preview}
                onOk={okPress(ctx, model)}
                pinnedParticipantIds={game.pinnedIds}
                listening={listening.enabled ? listening : undefined}
                userId={userId}
                authors={p.authors}
                afterEnd={<AfterEndOffer ctx={ctx} />}
                afterLeave={<AfterLeaveActions ctx={ctx} model={model} goToChat={p.goToChat} />}
                listeningExtras={listening.enabled ? { onReviewPrinciple: game.ask.reviewPrinciple, notices: game.tileNotices } : undefined}
              />
              <HideControlsButton button={hideButton} controls={controls} />
            </main>
            {said}
          </div>
          <Hides away={bare}>
            {inCall && !isDesktop && <PhoneStep step={phoneStepOf(step, game)} hidden={covered} askAway={askAway} game={game} userId={userId} authors={p.authors} model={model} tr={tr} onMirror={p.onMirror} />}
          </Hides>
        </div>
        <Hides away={bare}>
          <div className={cn('shrink-0', isDesktop && 'pt-2')}>
            {/* D39, D43: the row keeps its height when it is empty (a call without Clarify), so the stage never resizes because a
                round started or ended. */}
            {isDesktop && inCall && (
              <div data-testid="call-above-tray" className="min-h-[3.25rem]">
                <RoomAskPair slot={slotOf(step, p, askAway)} transcribe={tr.transcribe ?? null} onClarify={clarifyFirst(tr, p.onMirror)} solo={nobodyToAsk(step)} />
              </div>
            )}
            <CallControls
              model={model}
              ctx={ctx}
              chatOpen={p.chat.shown}
              chatDot={p.chat.dot}
              onChat={p.chat.press}
              onEnd={p.onEnd}
              isDesktop={isDesktop}
              moreOpen={panels.sheets.open !== null}
              onMore={() => (panels.sheets.open ? panels.sheets.close() : panels.sheets.show('more'))}
            />
          </div>
        </Hides>
        {inCall && <RoomNotices key={model.conversationId} step={step} game={game} userId={userId} knock={knock} isDesktop={isDesktop} panelOpen={panelOpen} call={ctx.call} live={ctx.live} model={model} chatOpen={p.chat.shown} onChat={p.chat.press} onThread={game.openThreadInCall} />}
      </div>
    </HiddenControlsContext.Provider>
  );
}
