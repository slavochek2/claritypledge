/**
 * @file RoomStepCard.tsx
 * @description P1857 (D4): the one next step, in one place. On a phone it is the white card above the controls: ask and
 * Clarify while nothing runs, then the whole round, which can be folded to one line. On a desktop it shows only that two
 * other people are in a round; asking floats above the tray (RoomAskPair) and a round stands in the chat's place.
 */
import { lazy, Suspense, type ReactNode } from 'react';
import { ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { ListeningRound } from '@/app/data/call-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { getFirstName } from '@/app/components/partners/utils';
import type { useCallListeningWiring } from '../use-call-listening-wiring';
import { CallPartBoundary, CallPanelFailed } from '../call-part-boundary';
import { askWord, foldedRoundParts, roundState, type RoomStep } from './room-step';
import { ASK_YIELDS_LIGHT } from './room-style';
import { askedToOptIn } from '@/app/hooks/listening-partners';

const RoundView = lazy(() => import('@/app/pages/chat/call/ListeningRoundThreadView').then((m) => ({ default: m.ListeningRoundThreadView })));

type Game = ReturnType<typeof useCallListeningWiring>;

/** A phone held sideways has no height for a card under the people, so it stands beside them (CallScreen.tsx). */
const PHONE_CARD = 'relative flex shrink-0 flex-col overflow-hidden rounded-t-2xl bg-white text-foreground [@media(max-height:500px)]:w-[46%] [@media(max-height:500px)]:self-stretch [@media(max-height:500px)]:rounded-l-2xl [@media(max-height:500px)]:rounded-tr-none';

function IdleCard({ onAsk, busy, onClarify, optedIn }: { onAsk?: () => void; busy: boolean; onClarify?: () => void; optedIn: boolean }) {
  if (!onAsk && !onClarify) return null;
  return (
    <section data-testid="next-step" data-step="idle" data-primary-action="next-step" aria-label={LISTENING_GAME_UI.nextStep} className={cn(PHONE_CARD, 'px-4 py-3 [@media(max-height:500px)]:justify-center')}>
      <div className="flex gap-2 [@media(max-height:500px)]:flex-col">
        {onAsk && (
          <Button type="button" data-testid="call-request-to-listen" disabled={busy} onClick={onAsk} className={cn('h-11 min-w-0 flex-[1.6] whitespace-nowrap px-2 text-base [@media(max-height:500px)]:flex-none', ASK_YIELDS_LIGHT)}>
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

function OthersRoundCard({ round, nameOf, isDesktop, quiet, onWatch }: { round: ListeningRound; nameOf: (id: string) => string; isDesktop: boolean; quiet: boolean; onWatch?: () => void }) {
  const second = round.status === 'pending' ? round.partnerId : round.listenerId;
  return (
    <section data-testid="next-step" data-step="others" data-primary-action="next-step" aria-label={LISTENING_GAME_UI.nextStep} className={cn(isDesktop ? 'mx-auto my-2 w-full max-w-md shrink-0 rounded-2xl bg-white text-foreground shadow-xl' : PHONE_CARD, 'space-y-2 px-4 py-3')}>
      <div className="space-y-0.5">
        <p className="text-base font-semibold leading-snug">{LISTENING_GAME_UI.othersRound(getFirstName(nameOf(round.speakerId)), getFirstName(nameOf(second)))}</p>
        <p className="text-sm leading-snug text-muted-foreground">{LISTENING_GAME_UI.othersRoundBody}</p>
      </div>
      {onWatch && (
        <Button type="button" variant={quiet ? 'outline' : 'default'} data-testid="call-watch-round" onClick={onWatch} className={cn('h-11 w-full text-base', !quiet && ASK_YIELDS_LIGHT)}>{LISTENING_GAME_UI.watchRound}</Button>
      )}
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

/** P1857 D22: a desktop's request card above the tray, where "two others are in a round" stands. `quiet` (D19): an open
 *  panel has the filled button, so Accept is blue-bordered. */
// Capped as the phone's card is (review round 1, Opus): a story opened in full scrolls inside the card, so the pictures and
// Accept stay in sight in a short window.
const DESKTOP_CARD = 'relative mx-auto my-2 flex max-h-[68%] w-full max-w-md shrink-0 flex-col overflow-hidden rounded-2xl bg-white text-foreground shadow-xl';
// Blue-bordered as the Button's outline variant draws it (P1529 G1; review round 1, Opus).
const ACCEPT_QUIET = '[&_[data-testid=listening-accept]]:border [&_[data-testid=listening-accept]]:border-blue-600 [&_[data-testid=listening-accept]]:bg-blue-50 [&_[data-testid=listening-accept]]:text-blue-700 [&_[data-testid=listening-accept]:hover]:bg-blue-100';

/** Your own round on a phone, and a request (asked, not yet accepted) on a desktop. Folded, it stays mounted, so an opened
 *  point and the slider keep their place. */
function RoundCard({ round, game, userId, authors, conversationId, nameOf, desktop, quiet }: {
  round: ListeningRound; game: Game; userId: string; authors: Record<string, ChatAuthor>; conversationId: string; nameOf: (id: string) => string; desktop: boolean; quiet: boolean;
}) {
  const canFold = round.status === 'active';
  const folded = canFold && game.round.folded;
  return (
    <>
      {folded && (
        <button type="button" data-testid="round-unfold" onClick={game.round.unfold} className="flex min-h-12 w-full shrink-0 items-center gap-2 rounded-t-2xl bg-white px-4 text-left text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(max-height:500px)]:w-[30%] [@media(max-height:500px)]:self-end">
          <FoldedLine {...foldedRoundParts(game.listening, round, userId, nameOf)} />
          <span className="flex shrink-0 items-center gap-1 text-blue-700">{LISTENING_GAME_UI.openFolded}<ChevronUp size={16} aria-hidden="true" /></span>
        </button>
      )}
      <section data-testid="next-step" data-step="round" data-round-state={String(roundState(game.listening, round, userId))} data-primary-action="next-step" aria-label={LISTENING_GAME_UI.roundThreadTitle} className={cn(desktop ? cn(DESKTOP_CARD, quiet && ACCEPT_QUIET, 'call-accept-yields') : cn(PHONE_CARD, 'max-h-[68%] [@media(max-height:500px)]:max-h-none'), folded && 'hidden')}>
        <CallPartBoundary key={round.id} part="chat-panel" fallback={<CallPanelFailed text={LISTENING_GAME_UI.roundNotLoaded} />}>
          <Suspense fallback={<div className="space-y-2 p-4"><Skeleton className="h-5 w-40" /><Skeleton className="h-16 w-full" /></div>}>
            <RoundView conversationId={conversationId} rootId={round.threadRootId ?? ''} viewerId={userId} authors={authors} onFold={canFold ? game.round.fold : undefined} />
          </Suspense>
        </CallPartBoundary>
      </section>
    </>
  );
}

export function RoomStepCard({ step, game, userId, authors, conversationId, isDesktop, hidden, quiet, onAsk, onClarify }: {
  step: RoomStep;
  game: Game;
  userId: string;
  authors: Record<string, ChatAuthor>;
  conversationId: string;
  isDesktop: boolean;
  /** A sheet covers the card: it stays mounted and the top bar says where the round stands. */
  hidden: boolean;
  /** An open panel has the filled button (D19). */
  quiet: boolean;
  onAsk?: () => void;
  /** Absent while neither Clarify nor Transcribe is offered (D16). */
  onClarify?: () => void;
}) {
  const nameOf = (id: string) => game.authorNames[id] ?? LISTENING_GAME_UI.someone;
  let card: ReactNode = null;
  if (step.kind === 'others') {
    // Nothing to offer while you are already watching it.
    const rootId = step.round.threadRootId;
    card = <OthersRoundCard round={step.round} nameOf={nameOf} isDesktop={isDesktop} quiet={quiet} onWatch={rootId && game.activeThreadId !== rootId ? () => game.openThreadInCall(rootId) : undefined} />;
  }
  else if (step.kind === 'round' && (!isDesktop || step.round.status === 'pending')) {
    card = <RoundCard round={step.round} game={game} userId={userId} authors={authors} conversationId={conversationId} nameOf={nameOf} desktop={isDesktop} quiet={quiet} />;
  }
  else if (isDesktop) return null;
  else card = <IdleCard onAsk={onAsk} busy={game.listening.busyAction !== null} onClarify={onClarify} optedIn={!askedToOptIn(game.listening)} />;
  return <div data-testid="call-step" className={hidden ? 'hidden' : 'contents'}>{card}</div>;
}
