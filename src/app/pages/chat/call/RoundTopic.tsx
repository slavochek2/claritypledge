/**
 * @file RoundTopic.tsx
 * @description The round's point or story. Where there is little room (a phone, or a short window) it is one
 * line that opens on a tap, so it does not push the round down (founder, P1767). P1857 D83: it opens to its whole text in
 * every step, and stays open or closed as it was left when the step changes (use-topic-open.ts). Round 8, D109: at a phone's
 * rating step it stands in the rating card, under the question. Round 11, D123: a story shows none of its text until it is
 * opened, at every size and in every step: one quiet line, "See the story".
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { cn } from '@/lib/utils';
import { TopicOpenMark } from './TopicOpenMark';
import { LISTENING_GAME_UI } from './call-listening-copy';
import type { ListeningRound } from '@/app/data/call-listening-game';
import type { RoundTopicPreview } from '@/app/data/call-listening-topics';
import { ListeningRoundPointCard } from './ListeningRoundPointCard';
import { ListeningRoundStoryCard } from './ListeningRoundStoryCard';
import { CanvasRoundPointCard } from './CanvasRoundPointCard';
import { CanvasSourceLine } from './CanvasSourceLine';
import { roundPointOwnerId } from './listening-round-point-owner';
import { keptTopicText } from './round-topics';
import { useTopicOpen } from './use-topic-open';
import { kindWord } from '@/app/components/shared/kind-labels';

type TopicPreview = RoundTopicPreview | null;

function KindLabel({ kind }: { kind: 'point' | 'story' }) {
  useLanguage();
  return <span className="mr-1.5 shrink-0 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-700">{kindWord(kind)}</span>;
}

/** The round's point or story as its card: a canvas point through its canvas (P1779), a point, a story, or the words alone. */
export function RoundTopicCard({ round, viewerId, topicPreview, kind, text }: { round: ListeningRound; viewerId: string; topicPreview: TopicPreview; kind: 'point' | 'story'; text: string | null }) {
  if (round.pointId && topicPreview?.canvas) {
    // P1779 founder UAT: a canvas point is the standard card with working position buttons for either player,
    // under one line naming its canvas, version and box (a tap opens the canvas).
    return (
      <div className="flex flex-col gap-1">
        <CanvasSourceLine source={topicPreview.canvas} />
        <CanvasRoundPointCard
          key={round.pointId}
          point={{ id: round.pointId, text: topicPreview.text, visibility: topicPreview.canvas.visibility ?? 'private', canvas: topicPreview.canvas, position: topicPreview.canvas.position }}
          viewerId={viewerId}
        />
      </div>
    );
  }
  if (round.pointId) return <ListeningRoundPointCard pointId={round.pointId} viewerId={viewerId} ownerId={roundPointOwnerId(round, viewerId)} fallbackText={text} />;
  if (round.storyId) return <ListeningRoundStoryCard storyId={round.storyId} viewerId={viewerId} fallbackText={text} />;
  return (
    <div data-testid="listening-topic-preview" className="rounded-lg border bg-white px-3 py-2 text-xs shadow-sm">
      <KindLabel kind={kind} />
      <span className="break-words text-foreground">{text}</span>
    </div>
  );
}

/** Round 8, D109: a phone's rating card holds the point or story as text, up to three lines (fewer on a low phone, never less
 *  than the first), and the press that opens all of it. */
function TopicText({ kind, text, open, bodyId, onToggle }: { kind: 'point' | 'story'; text: string; open: boolean; bodyId: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      data-testid="listening-topic-line"
      aria-expanded={open}
      aria-controls={bodyId}
      onClick={onToggle}
      className="relative flex w-full items-end rounded-md bg-slate-100 px-2 py-1.5 text-left text-sm leading-5 after:absolute after:-inset-y-1 after:inset-x-0 after:content-[''] [@media(max-height:600px)]:py-0.5"
    >
      <span data-testid="listening-topic-text" className={open ? 'min-w-0 flex-1' : 'line-clamp-3 min-w-0 flex-1 break-words text-foreground [@media(min-height:601px)_and_(max-height:760px)]:line-clamp-2 [@media(max-height:600px)]:line-clamp-1'}>
        <KindLabel kind={kind} />
        {!open && text}
      </span>
      <TopicOpenMark open={open} />
    </button>
  );
}

/** D123: a story's whole control, as in the request notice (D107). 40 px to tap in a lower line. `low`: a running round on a
 *  short phone, where the line is lower and its reach grows over the text above. Its card is read as it
 *  opens: the last story read shows at once, and one that could not be read is tried again. */
function StoryTopic({ open, low, onToggle, boxRef, children }: { open: boolean; low: boolean; onToggle: () => void; boxRef: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  useLanguage();
  const bodyId = useId();
  return (
    <div ref={boxRef} className="shrink-0" data-testid="listening-round-topic" data-topic-open={open ? '' : undefined}>
      <button
        type="button"
        data-testid="listening-topic-line"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
        className={cn(
          "relative flex h-8 items-center rounded-md pr-2 after:absolute after:-inset-y-1 after:inset-x-0 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          low && '[@media(max-height:600px)]:h-6 [@media(max-height:600px)]:after:-top-3',
        )}
      >
        <TopicOpenMark open={open} closedWord={LISTENING_GAME_UI.seeTheStory} />
      </button>
      <div id={bodyId} className={open ? 'mt-1' : 'hidden'}>{open && children}</div>
    </div>
  );
}

/** What the round is about; no kind: nothing. A round known only by its preview has no id of its own. */
function topicOf(round: ListeningRound, topicPreview: TopicPreview): { kind: 'point' | 'story' | undefined; id: string | null } {
  if (round.pointId) return { kind: 'point', id: round.pointId };
  if (round.storyId) return { kind: 'story', id: round.storyId };
  return { kind: topicPreview?.kind, id: null };
}

/** The part of the sheet that scrolls around this, if any. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

/** px: lower than this ("Show less", the author's row and one line) the card goes to the top without the line over it. */
const TWO_ROWS = 110;

/** "Show all" in the rating card: the opened point comes to the top of what scrolls. On a low phone it stood under the
 *  question with only its author in view, so the press hid the words it was pressed for. Only a press moves it: a point that
 *  arrives open (D83) leaves the question in view. */
function useTopOnOpen(open: boolean, toggle: () => void): [RefObject<HTMLDivElement | null>, () => void] {
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current || !box.current) return;
    pressed.current = false;
    const scroller = scrollerOf(box.current);
    if (!scroller) return;
    if (!open) {
      scroller.scrollTop = 0; // "Show less" brings the question back
      return;
    }
    const top = scroller.clientHeight < TWO_ROWS ? box.current.lastElementChild ?? box.current : box.current;
    scroller.scrollTop += top.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  }, [open]);
  return [box, () => { pressed.current = true; toggle(); }];
}

/** `inCard`: inside a phone's rating card (D109) instead of a line of its own. */
export function RoundTopic({ round, viewerId, topicPreview, inCard = false }: { round: ListeningRound; viewerId: string; topicPreview: TopicPreview; inCard?: boolean }) {
  const bodyId = useId();
  const { kind, id } = topicOf(round, topicPreview);
  const [open, toggle] = useTopicOpen(kind ?? 'point', id ?? round.id);
  const [box, pressInCard] = useTopOnOpen(open, toggle);
  if (!kind) return null;
  // The Speaker picked it from their list a moment ago: its words are known before the round's own preview arrives.
  const text = topicPreview?.text ?? keptTopicText(viewerId, kind, id ?? '');
  // A story with an id is read by its card, so a watcher with no preview text yet still gets it; a story known only by a preview needs the words.
  if (kind === 'story' && !text && !round.storyId) return null;
  const card = <RoundTopicCard round={round} viewerId={viewerId} topicPreview={topicPreview} kind={kind} text={text} />;
  if (kind === 'story') return <StoryTopic open={open} low={round.status !== 'pending'} onToggle={inCard ? pressInCard : toggle} boxRef={box}>{card}</StoryTopic>;
  if (inCard) {
    return (
      <div ref={box} data-testid="listening-round-topic" data-topic-open={open ? '' : undefined}>
        <TopicText kind={kind} text={text ?? ''} open={open} bodyId={bodyId} onToggle={pressInCard} />
        <div id={bodyId} className={open ? 'mt-2' : 'hidden'}>
          {card}
        </div>
      </div>
    );
  }
  return (
    <div className="shrink-0" data-testid="listening-round-topic" data-topic-open={open ? '' : undefined}>
      <button
        type="button"
        data-testid="listening-topic-line"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={toggle}
        className="flex min-h-10 w-full items-center rounded-lg border bg-white px-3 text-left text-sm shadow-sm lg:hidden [@media(max-height:700px)]:flex"
      >
        <KindLabel kind={kind} />
        <span className="min-w-0 flex-1 truncate text-foreground">{text ?? ''}</span>
        <TopicOpenMark open={open} />
      </button>
      <div id={bodyId} className={open ? 'max-lg:mt-2 [@media(max-height:700px)]:mt-2' : 'max-lg:hidden [@media(max-height:700px)]:hidden'}>
        {card}
      </div>
    </div>
  );
}
