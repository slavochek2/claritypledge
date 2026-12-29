/**
 * @file RequestNotice.tsx
 * @description P1857 D72 (founder: "kind of a notification and a small thing on the top"): someone asks you to listen. A
 * small notice of its own, the same at every size and whatever is open: who asks, Accept ("Review principle" for someone
 * not opted in, D108) and Not now. A point or story opens
 * inside it, with its own scroll, and is open in the round too once accepted (D83). It stays until it is answered or withdrawn; only Accept opens the round.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useId } from 'react';
import { Button } from '@/components/ui/button';
import { getFirstName } from '@/app/components/partners/utils';
import { NarrowColumn } from '@/app/components/shared/presentational/narrow-column';
import { askedToOptIn } from '@/app/hooks/listening-partners';
import type { ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { RoundTopicCard } from '@/app/pages/chat/call/RoundTopic';
import { TopicOpenMark } from '@/app/pages/chat/call/TopicOpenMark';
import { useTopicOpen } from '@/app/pages/chat/call/use-topic-open';
import { useTopicPreview } from '@/app/pages/chat/call/use-topic-preview';
import type { RoomGame } from '../use-call-listening-wiring';
import { focusAccept } from './focus-accept';

/** Someone typing keeps their place: the request does not pull the keys out of a text box. */
const typing = () => {
  const el = document.activeElement as HTMLElement | null;
  return Boolean(el && (el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range'].includes((el as HTMLInputElement).type))));
};

/** Round 7, D92: the request takes the keyboard's focus when it arrives (the hidden Request to listen used to lead here). */
function useFocusOnArrival(roundId: string) {
  useEffect(() => { if (!typing()) focusAccept(); }, [roundId]);
}

/** D110: Accept is blue-bordered only when another filled button was on screen as it arrived (one-filled.ts). */
export function RequestNotice({ round, game, userId }: { round: ListeningRound; game: Pick<RoomGame, 'listening' | 'authorNames' | 'ask'>; userId: string }) {
  useLanguage();
  const bodyId = useId();
  useFocusOnArrival(round.id);
  const kind = round.pointId ? 'point' : round.storyId ? 'story' : null;
  const [open, toggle] = useTopicOpen(kind ?? 'point', round.pointId ?? round.storyId ?? round.id);
  const preview = useTopicPreview(round.id, round.pointId, round.storyId);
  const busy = game.listening.busyAction !== null;
  const asker = getFirstName(game.authorNames[round.speakerId] ?? LISTENING_GAME_UI.someone);
  return (
    <section data-testid="listening-request-notice" aria-label={LISTENING_GAME_UI.incomingAsk(asker)} className="flex max-h-[50dvh] min-h-0 w-full shrink flex-col rounded-xl bg-white px-3 py-2.5 text-foreground shadow-xl ring-1 ring-black/10">
      <p className="flex shrink-0 text-sm font-semibold leading-5"><span className="min-w-0 truncate">{asker}</span><span className="shrink-0 whitespace-pre">{LISTENING_GAME_UI.asksYouToListen}</span></p>
      {kind && (
        // 40 px to tap in a 24 px line: the rest of it lies over the lines around, which take no press.
        <button type="button" data-testid="request-topic" aria-expanded={open} aria-controls={bodyId} onClick={toggle} className="-my-2 flex h-10 shrink-0 items-center gap-1 self-start rounded-md pr-2 text-sm font-medium text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {/* D107: none of the text shows yet, so the one control says what it opens. */}
          <TopicOpenMark open={open} closedWord={kind === 'story' ? LISTENING_GAME_UI.seeTheStory : LISTENING_GAME_UI.seeThePoint} />
        </button>
      )}
      {kind && open && (
        <div id={bodyId} data-testid="request-topic-body" className="my-1 min-h-0 flex-1 overflow-y-auto">
          <NarrowColumn value={true}><RoundTopicCard round={round} viewerId={userId} topicPreview={preview} kind={kind} text={preview?.text ?? null} /></NarrowColumn>
        </div>
      )}
      {/* D108: not opted in, the press opens the principle, and the button says so; the yes there accepts (use-room-ask.ts). */}
      <div className="mt-2 flex shrink-0 gap-2">
        <Button type="button" data-testid="listening-accept" disabled={busy} onClick={game.ask.acceptRequest} className="h-10 min-w-0 flex-1">{askedToOptIn(game.listening) ? LISTENING_GAME_UI.reviewPrinciple : LISTENING_GAME_UI.accept}</Button>
        <Button type="button" variant="outline" data-testid="listening-not-now" disabled={busy} onClick={game.ask.declineRequest} className="h-10 min-w-0 flex-1">{LISTENING_GAME_UI.notNow}</Button>
      </div>
    </section>
  );
}
