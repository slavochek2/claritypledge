/**
 * @file RequestNotice.tsx
 * @description P1857 D72 (founder: "kind of a notification and a small thing on the top"): someone asks you to listen. A
 * small notice of its own, the same at every size and whatever is open: who asks, Accept and Not now. A point or story opens
 * inside it, with its own scroll, and is open in the round too once accepted (D83). It stays until it is answered or withdrawn; only Accept opens the round.
 */
import { useId } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getFirstName } from '@/app/components/partners/utils';
import { NarrowColumn } from '@/app/components/shared/presentational/narrow-column';
import { askedToOptIn } from '@/app/hooks/listening-partners';
import type { ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { RoundTopicCard } from '@/app/pages/chat/call/RoundTopic';
import { useTopicOpen } from '@/app/pages/chat/call/use-topic-open';
import { useTopicPreview } from '@/app/pages/chat/call/use-topic-preview';
import type { RoomGame } from '../use-call-listening-wiring';

/** D19: an open panel has the filled button, so Accept is blue-bordered (`quiet`); a dialog over the call makes it yield too
 *  (`call-accept-yields`, index.css). */
export function RequestNotice({ round, game, userId, quiet }: { round: ListeningRound; game: Pick<RoomGame, 'listening' | 'authorNames' | 'ask'>; userId: string; quiet: boolean }) {
  const bodyId = useId();
  const kind = round.pointId ? 'point' : round.storyId ? 'story' : null;
  const [open, toggle] = useTopicOpen(kind ?? 'point', round.pointId ?? round.storyId ?? round.id);
  const preview = useTopicPreview(round.id, round.pointId, round.storyId);
  const busy = game.listening.busyAction !== null;
  const asker = getFirstName(game.authorNames[round.speakerId] ?? LISTENING_GAME_UI.someone);
  return (
    <section data-testid="listening-request-notice" aria-label={LISTENING_GAME_UI.incomingAsk(asker)} className="call-accept-yields flex max-h-[50dvh] min-h-0 w-full shrink flex-col rounded-xl bg-white px-3 py-2.5 text-foreground shadow-xl ring-1 ring-black/10">
      <p className="flex shrink-0 text-sm font-semibold leading-5"><span className="min-w-0 truncate">{asker}</span><span className="shrink-0 whitespace-pre">{LISTENING_GAME_UI.asksYouToListen}</span></p>
      {kind && (
        // 40 px to tap in a 24 px line: the rest of it lies over the lines around, which take no press.
        <button type="button" data-testid="request-topic" aria-expanded={open} aria-controls={bodyId} onClick={toggle} className="-my-2 flex h-10 shrink-0 items-center gap-1 self-start rounded-md pr-2 text-sm font-medium text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {kind === 'story' ? LISTENING_GAME_UI.aboutStory : LISTENING_GAME_UI.aboutPoint}
          <ChevronDown className={cn('h-4 w-4', open && 'rotate-180')} aria-hidden="true" />
        </button>
      )}
      {kind && open && (
        <div id={bodyId} data-testid="request-topic-body" className="my-1 min-h-0 flex-1 overflow-y-auto">
          <NarrowColumn value={true}><RoundTopicCard round={round} viewerId={userId} topicPreview={preview} kind={kind} text={preview?.text ?? null} /></NarrowColumn>
        </div>
      )}
      {askedToOptIn(game.listening) && <p data-testid="listening-accept-order" className="shrink-0 text-xs leading-4 text-muted-foreground">{LISTENING_GAME_UI.acceptOpensPrinciple}</p>}
      <div className="mt-2 flex shrink-0 gap-2">
        <Button type="button" variant={quiet ? 'outline' : 'default'} data-testid="listening-accept" disabled={busy} onClick={game.ask.acceptRequest} className="h-10 min-w-0 flex-1">{LISTENING_GAME_UI.accept}</Button>
        <Button type="button" variant="outline" data-testid="listening-not-now" disabled={busy} onClick={game.ask.declineRequest} className="h-10 min-w-0 flex-1">{LISTENING_GAME_UI.notNow}</Button>
      </div>
    </section>
  );
}
