/**
 * @file RoomStepCard.tsx
 * @description P1857 (D4): the one next step, in one place. On a phone it is the white card above the controls: ask and
 * Clarify while nothing runs, then the whole round, which can be folded to one line. On a desktop: two others'
 * round floats over the pictures (round 3, D39); a request to you stands over the side panel (round 4, D56); asking stays
 * above the tray (RoomAskPair), and your own request and round stand in the chat's place (D55).
 */
import { lazy, Suspense, type ReactNode } from 'react';
import { Bell, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { ListeningRound } from '@/app/data/call-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { getFirstName } from '@/app/components/partners/utils';
import type { useCallListeningWiring } from '../use-call-listening-wiring';
import { incomingRound } from '../use-room-ask';
import { CallPartBoundary, CallPanelFailed } from '../call-part-boundary';
import { askWord, foldedRoundParts, roundState, type RoomStep } from './room-step';
import { ASK_YIELDS_LIGHT } from './room-style';
import { askedToOptIn } from '@/app/hooks/listening-partners';
import { NarrowColumn } from '@/app/components/shared/presentational/narrow-column';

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

/** P1857 round 3, D39: on a desktop two others' round floats at the
 *  top right of the call, over the pictures and left of the side panel, outside the layout: no picture, tray or panel
 *  moves or resizes. Below the top bar's people button; capped so it never reaches the ask pair and the tray. */
const DESKTOP_FLOAT = 'absolute right-3 top-16 z-30 flex max-h-[calc(100%-13rem)] w-[24rem] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl bg-white text-foreground shadow-xl';
/** Round 4, D56: a request to you stands over the side panel, below its top row, so the panel's tabs and × stay usable and
 *  nothing in the panel changes; with the panel closed it is in the same place, where the panel opens. Drawn at the call
 *  screen's root (RoomSide.tsx), a little narrower than the panel. It ends above the tray. */
const OVER_PANEL = 'absolute right-4 top-[3.75rem] z-30 flex max-h-[calc(100%-13rem)] w-[364px] max-w-[calc(100%-2rem)] flex-col overflow-hidden rounded-2xl bg-white text-foreground shadow-xl ring-1 ring-black/10';
/** A floating request about a point or story keeps one height (its height with a point, measured), so the point or story,
 *  loading late, grows inside its own scrolling area and cannot push Accept from under a press. Sized by its content, a
 *  card anchored at the top grows downward, where above the tray (D22) it grew upward and Accept stayed. */
const FLOAT_TOPIC_HEIGHT = 'h-[19rem]';

type WatcherBell = { busy: boolean; onRing: () => void } | null;

function OthersRoundCard({ round, nameOf, isDesktop, quiet, onWatch, bell }: { round: ListeningRound; nameOf: (id: string) => string; isDesktop: boolean; quiet: boolean; onWatch?: () => void; bell: WatcherBell }) {
  const second = round.status === 'pending' ? round.partnerId : round.listenerId;
  return (
    <section data-testid="next-step" data-step="others" data-floating={isDesktop ? '' : undefined} data-primary-action="next-step" aria-label={LISTENING_GAME_UI.nextStep} className={cn(isDesktop ? DESKTOP_FLOAT : PHONE_CARD, 'space-y-2 px-4 py-3')}>
      <div className="space-y-0.5">
        <p className="text-base font-semibold leading-snug">{LISTENING_GAME_UI.othersRound(getFirstName(nameOf(round.speakerId)), getFirstName(nameOf(second)))}</p>
        <p className="text-sm leading-snug text-muted-foreground">{LISTENING_GAME_UI.othersRoundBody}</p>
      </div>
      {/* Side by side, so on a desktop the card ends above the role card of the picture under it (D51). */}
      <div className="flex gap-2 empty:hidden">
        {onWatch && (
          <Button type="button" variant={quiet ? 'outline' : 'default'} data-testid="call-watch-round" onClick={onWatch} className={cn('h-11 min-w-0 flex-1 px-2 text-base', !quiet && ASK_YIELDS_LIGHT)}>{LISTENING_GAME_UI.watchRound}</Button>
        )}
        {/* D39: a desktop watcher's bell (D3) is here, since their pictures no longer change for the round; also while you
            watch it in the panel, whose own bell (WatcherBell) is phone-only. */}
        {isDesktop && bell && (
          <Button type="button" variant="outline" data-testid="tile-ring" disabled={bell.busy} onClick={bell.onRing} className="h-11 min-w-0 flex-1 px-2 text-base">
            <Bell className="h-4 w-4" aria-hidden="true" />{LISTENING_GAME_UI.ringBellAction}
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

// D19: an open panel has the filled button, so Accept is blue-bordered (`quiet`).
// Blue-bordered as the Button's outline variant draws it (P1529 G1; review round 1, Opus).
const ACCEPT_QUIET = '[&_[data-testid=listening-accept]]:border [&_[data-testid=listening-accept]]:border-blue-600 [&_[data-testid=listening-accept]]:bg-blue-50 [&_[data-testid=listening-accept]]:text-blue-700 [&_[data-testid=listening-accept]:hover]:bg-blue-100';

/** Your own round on a phone, and a request to you on a desktop (`overPanel`, D56). Folded, it stays mounted, so an opened
 *  point and the slider keep their place. */
function RoundCard({ round, game, userId, authors, conversationId, nameOf, overPanel, quiet }: {
  round: ListeningRound; game: Game; userId: string; authors: Record<string, ChatAuthor>; conversationId: string; nameOf: (id: string) => string;
  overPanel: boolean; quiet: boolean;
}) {
  const canFold = round.status === 'active';
  const folded = canFold && game.round.folded;
  const place = overPanel ? cn(OVER_PANEL, (round.pointId || round.storyId) && FLOAT_TOPIC_HEIGHT, quiet && ACCEPT_QUIET, 'call-accept-yields') : cn(PHONE_CARD, 'max-h-[68%] [@media(max-height:500px)]:max-h-none');
  return (
    <>
      {folded && (
        <button type="button" data-testid="round-unfold" onClick={game.round.unfold} className="flex min-h-12 w-full shrink-0 items-center gap-2 rounded-t-2xl bg-white px-4 text-left text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(max-height:500px)]:w-[30%] [@media(max-height:500px)]:self-end">
          <FoldedLine {...foldedRoundParts(game.listening, round, userId, nameOf)} />
          <span className="flex shrink-0 items-center gap-1 text-blue-700">{LISTENING_GAME_UI.openFolded}<ChevronUp size={16} aria-hidden="true" /></span>
        </button>
      )}
      <section data-testid="next-step" data-step="round" data-round-state={String(roundState(game.listening, round, userId))} data-floating={overPanel ? '' : undefined} data-primary-action="next-step" aria-label={LISTENING_GAME_UI.roundThreadTitle} className={cn(place, folded && 'hidden')}>
        {/* A narrow column on any window, as the chat panel is (P1711): a point card here keeps its phone layout, so its
            position buttons fit the card rather than the window (round 3: cut in the floating request when the point
            had an owner row). */}
        <NarrowColumn value={true}>
          <CallPartBoundary key={round.id} part="chat-panel" fallback={<CallPanelFailed text={LISTENING_GAME_UI.roundNotLoaded} />}>
            <Suspense fallback={<div className="space-y-2 p-4"><Skeleton className="h-5 w-40" /><Skeleton className="h-16 w-full" /></div>}>
              <RoundView conversationId={conversationId} rootId={round.threadRootId ?? ''} viewerId={userId} authors={authors} onFold={canFold ? game.round.fold : undefined} />
            </Suspense>
          </CallPartBoundary>
        </NarrowColumn>
      </section>
    </>
  );
}

/** D56: the request to you on a desktop, over the side panel or where it opens. */
export function RequestOverPanel({ game, userId, authors, conversationId, quiet }: { game: Game; userId: string; authors: Record<string, ChatAuthor>; conversationId: string; quiet: boolean }) {
  const round = incomingRound(game.listening, userId);
  if (!round) return null;
  return <RoundCard round={round} game={game} userId={userId} authors={authors} conversationId={conversationId} nameOf={(id) => game.authorNames[id] ?? LISTENING_GAME_UI.someone} overPanel quiet={quiet} />;
}

export function RoomStepCard({ step, game, userId, authors, conversationId, isDesktop, hidden, quiet, onAsk, onClarify, bell = null }: {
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
  /** A desktop watcher's bell during two others' round (D3, D39). */
  bell?: WatcherBell;
}) {
  const nameOf = (id: string) => game.authorNames[id] ?? LISTENING_GAME_UI.someone;
  let card: ReactNode = null;
  if (step.kind === 'others') {
    // Nothing to offer while you are already watching it.
    const rootId = step.round.threadRootId;
    card = <OthersRoundCard round={step.round} nameOf={nameOf} isDesktop={isDesktop} quiet={quiet} onWatch={rootId && game.activeThreadId !== rootId ? () => game.openThreadInCall(rootId) : undefined} bell={bell} />;
  }
  else if (isDesktop) return null;
  else if (step.kind === 'round') card = <RoundCard round={step.round} game={game} userId={userId} authors={authors} conversationId={conversationId} nameOf={nameOf} overPanel={false} quiet={quiet} />;
  else card = <IdleCard onAsk={onAsk} busy={game.listening.busyAction !== null} onClarify={onClarify} optedIn={!askedToOptIn(game.listening)} />;
  return <div data-testid="call-step" className={hidden ? 'hidden' : 'contents'}>{card}</div>;
}
