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
import { foldedRoundLine, roundState, type RoomStep } from './room-step';
import { ASK_YIELDS_LIGHT } from './room-style';

const RoundView = lazy(() => import('@/app/pages/chat/call/ListeningRoundThreadView').then((m) => ({ default: m.ListeningRoundThreadView })));

type Game = ReturnType<typeof useCallListeningWiring>;

/** A phone held sideways has no height for a card under the people, so it stands beside them (CallScreen.tsx). */
const PHONE_CARD = 'relative flex shrink-0 flex-col overflow-hidden rounded-t-2xl bg-white text-foreground [@media(max-height:500px)]:w-[46%] [@media(max-height:500px)]:self-stretch [@media(max-height:500px)]:rounded-l-2xl [@media(max-height:500px)]:rounded-tr-none';

function IdleCard({ onAsk, busy, onClarify }: { onAsk?: () => void; busy: boolean; onClarify?: () => void }) {
  if (!onAsk && !onClarify) return null;
  return (
    <section data-testid="next-step" data-step="idle" data-primary-action="next-step" aria-label={LISTENING_GAME_UI.nextStep} className={cn(PHONE_CARD, 'px-4 py-3 [@media(max-height:500px)]:justify-center')}>
      <div className="flex gap-2 [@media(max-height:500px)]:flex-col">
        {onAsk && (
          <Button type="button" data-testid="call-request-to-listen" disabled={busy} onClick={onAsk} className={cn('h-11 min-w-0 flex-[1.6] whitespace-nowrap px-2 text-base [@media(max-height:500px)]:flex-none', ASK_YIELDS_LIGHT)}>
            {LISTENING_GAME_UI.pullUpToSpeak}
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
    <section data-testid="next-step" data-step="others" data-primary-action="next-step" aria-label={LISTENING_GAME_UI.nextStep} className={cn(isDesktop ? 'mx-auto mb-2 w-full max-w-md shrink-0 rounded-2xl bg-white text-foreground shadow-xl' : PHONE_CARD, 'space-y-2 px-4 py-3')}>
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

/** Your own round on a phone. Folded, it stays mounted, so an opened point and the slider keep their place. */
function RoundCard({ round, game, userId, authors, conversationId, nameOf }: {
  round: ListeningRound; game: Game; userId: string; authors: Record<string, ChatAuthor>; conversationId: string; nameOf: (id: string) => string;
}) {
  const canFold = round.status === 'active';
  const folded = canFold && game.round.folded;
  return (
    <>
      {folded && (
        <button type="button" data-testid="round-unfold" onClick={game.round.unfold} className="flex min-h-12 w-full shrink-0 items-center gap-2 rounded-t-2xl bg-white px-4 text-left text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(max-height:500px)]:w-[30%] [@media(max-height:500px)]:self-end">
          <span className="min-w-0 flex-1 truncate">{foldedRoundLine(game.listening, round, userId, nameOf)}</span>
          <span className="flex shrink-0 items-center gap-1 text-blue-700">{LISTENING_GAME_UI.openFolded}<ChevronUp size={16} aria-hidden="true" /></span>
        </button>
      )}
      <section data-testid="next-step" data-step="round" data-round-state={String(roundState(game.listening, round, userId))} data-primary-action="next-step" aria-label={LISTENING_GAME_UI.roundThreadTitle} className={cn(PHONE_CARD, 'max-h-[68%] [@media(max-height:500px)]:max-h-none', folded && 'hidden')}>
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
  else if (isDesktop) return null;
  else if (step.kind === 'round') card = <RoundCard round={step.round} game={game} userId={userId} authors={authors} conversationId={conversationId} nameOf={nameOf} />;
  else card = <IdleCard onAsk={onAsk} busy={game.listening.busyAction !== null} onClarify={onClarify} />;
  return <div data-testid="call-step" className={hidden ? 'hidden' : 'contents'}>{card}</div>;
}
