/**
 * @file RoomStepCard.tsx
 * @description P1857 (D4): a phone's one next step, the white card above the controls: ask and Clarify while nothing runs,
 * then the whole round, which can be folded to one line. On a desktop asking stands above the tray (RoomAskPair.tsx) and the
 * round in the side panel. A request to you is a notice at the top at every size (D72, RoomNotices.tsx).
 */
import { lazy, Suspense, type ReactNode } from 'react';
import { ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { ListeningRound } from '@/app/data/call-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { RoomGame } from '../use-call-listening-wiring';
import { CallPartBoundary, CallPanelFailed } from '../call-part-boundary';
import { askWord, foldedRoundParts, roundState, type RoomStep } from './room-step';
import { ASK_YIELDS_LIGHT, PHONE_CARD } from './room-style';
import { askedToOptIn } from '@/app/hooks/listening-partners';
import { NarrowColumn } from '@/app/components/shared/presentational/narrow-column';

const RoundView = lazy(() => import('@/app/pages/chat/call/ListeningRoundThreadView').then((m) => ({ default: m.ListeningRoundThreadView })));

type Game = Omit<RoomGame, 'pinnedIds'>;

function IdleCard({ onAsk, busy, onClarify, quiet, optedIn, keepAskPlace }: { onAsk?: () => void; busy: boolean; onClarify?: () => void; quiet: boolean; optedIn: boolean; keepAskPlace: boolean }) {
  if (!onAsk && !onClarify) return null;
  return (
    <section data-testid="next-step" data-step="idle" data-primary-action="next-step" aria-label={LISTENING_GAME_UI.nextStep} className={cn(PHONE_CARD, 'px-4 py-3 [@media(max-height:500px)]:justify-center')}>
      <div className="flex gap-2 [@media(max-height:500px)]:flex-col">
        {onAsk && (
          <Button type="button" variant={quiet ? 'outline' : 'default'} data-testid="call-request-to-listen" disabled={busy} onClick={onAsk} className={cn('h-11 min-w-0 flex-[1.6] whitespace-nowrap px-2 text-base [@media(max-height:500px)]:flex-none', !quiet && ASK_YIELDS_LIGHT)}>
            {askWord(optedIn)}
          </Button>
        )}
        {/* Round 7, D92: a request to you waits; nothing shows where Request to listen was, so Clarify keeps its place and size.
            The place is held by the same button drawn invisible: an empty box would share the free width differently. */}
        {!onAsk && keepAskPlace && onClarify && (
          <Button type="button" variant={quiet ? 'outline' : 'default'} tabIndex={-1} aria-hidden="true" className="invisible h-11 min-w-0 flex-[1.6] whitespace-nowrap px-2 text-base [@media(max-height:500px)]:hidden">
            {askWord(optedIn)}
          </Button>
        )}
        {onClarify && (
          <Button type="button" variant="outline" data-testid="call-clarify" onClick={onClarify} className="h-11 min-w-0 flex-1 text-base [@media(max-height:500px)]:flex-none">
            {LISTENING_GAME_UI.clarify}
          </Button>
        )}
      </div>
    </section>
  );
}

/** D24: the name part gives way first; what the round needs from you stays whole. */
function FoldedLine({ who, says }: { who: string; says: string }) {
  return (
    <span data-testid="round-folded-line" className="flex min-w-0 flex-1 items-baseline">
      <span className="min-w-0 truncate">{who}</span>
      <span className="shrink-0 whitespace-pre">{` · ${says}`}</span>
    </span>
  );
}

/** Your own round on a phone, also while your request waits. Folded (D65: "Hide"), it stays mounted, so an opened point and
 *  the slider keep their place. */
function RoundCard({ round, game, userId, authors, conversationId, nameOf }: {
  round: ListeningRound; game: Game; userId: string; authors: Record<string, ChatAuthor>; conversationId: string; nameOf: (id: string) => string;
}) {
  const { folded } = game.round;
  // D65, D74: once it is over there is nothing to hide: × closes it.
  const wayOut = game.over?.round.id === round.id ? { closePanel: game.over.close, closeName: CALL_SCREEN_COPY.close } : { onFold: game.round.fold };
  return (
    <>
      {folded && (
        <button type="button" data-testid="round-unfold" onClick={game.round.unfold} className="flex min-h-12 w-full shrink-0 items-center gap-2 rounded-t-2xl bg-white px-4 text-left text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(max-height:500px)]:w-[30%] [@media(max-height:500px)]:self-end">
          <FoldedLine {...foldedRoundParts(game.listening, round, userId, nameOf)} />
          <span className="flex shrink-0 items-center gap-1 text-blue-700">{LISTENING_GAME_UI.openFolded}<ChevronUp size={16} aria-hidden="true" /></span>
        </button>
      )}
      <section data-testid="next-step" data-step="round" data-round-state={String(roundState(game.listening, round, userId))} data-primary-action="next-step" aria-label={LISTENING_GAME_UI.roundThreadTitle} className={cn(PHONE_CARD, 'max-h-[calc(100%-var(--pair-room,40%))] [@media(max-height:500px)]:!max-h-none', folded && 'hidden')}>
        {/* A narrow column on any window, as the chat panel is (P1711): a point card here keeps its phone layout. */}
        <NarrowColumn value={true}>
          <CallPartBoundary key={round.id} part="chat-panel" fallback={<CallPanelFailed text={LISTENING_GAME_UI.roundNotLoaded} />}>
            <Suspense fallback={<div className="space-y-2 p-4"><Skeleton className="h-5 w-40" /><Skeleton className="h-16 w-full" /></div>}>
              <RoundView conversationId={conversationId} rootId={round.threadRootId ?? ''} viewerId={userId} authors={authors} {...wayOut} />
            </Suspense>
          </CallPartBoundary>
        </NarrowColumn>
      </section>
    </>
  );
}

export function RoomStepCard({ step, game, userId, authors, conversationId, hidden, quiet, onAsk, keepAskPlace = false, onClarify }: {
  step: RoomStep;
  game: Game;
  userId: string;
  authors: Record<string, ChatAuthor>;
  conversationId: string;
  /** A sheet covers the card: it stays mounted, and closing the sheet leads back to it (D73). */
  hidden: boolean;
  /** Something else has the filled button (D19). */
  quiet: boolean;
  onAsk?: () => void;
  /** D92: a request to you waits, so there is no ask; Clarify stays where it stands beside it. */
  keepAskPlace?: boolean;
  /** Absent while neither Clarify nor Transcribe is offered (D16). */
  onClarify?: () => void;
}) {
  const nameOf = (id: string) => game.authorNames[id] ?? LISTENING_GAME_UI.someone;
  let card: ReactNode;
  // Two others' round has the line under the top bar (round 7, D99): the card stays as it is with nothing running.
  if (step.kind === 'round') card = <RoundCard round={step.round} game={game} userId={userId} authors={authors} conversationId={conversationId} nameOf={nameOf} />;
  else card = <IdleCard onAsk={onAsk} busy={game.listening.busyAction !== null} onClarify={onClarify} quiet={quiet} optedIn={!askedToOptIn(game.listening)} keepAskPlace={keepAskPlace} />;
  return <div data-testid="call-step" className={hidden ? 'hidden' : 'contents'}>{card}</div>;
}
