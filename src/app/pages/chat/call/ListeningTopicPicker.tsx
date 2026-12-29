/**
 * @file ListeningTopicPicker.tsx
 * @description What a request to listen is about (P1725, P1857 D55): the optional list (TopicChoiceList.tsx, D63: no
 * "nothing" row). Once a point or story is picked it shows as its full card in the list's place (P1772;
 * a story from P1778 UAT 1), with Change and Remove side by side directly under it (D66). Change, then closing the list,
 * keeps the choice; Remove goes back to the list with the focus in its search (D66). On a phone the picked one is one line
 * that opens to its whole text (D83).
 */
import { useLanguage } from '@/i18n/use-language';
import type { PositionType } from '@/app/types';
import { useEffect, useId, useRef, useState } from 'react';
import { TopicOpenMark } from './TopicOpenMark';
import { Button } from '@/components/ui/button';
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { ListeningRoundPointCard } from './ListeningRoundPointCard';
import { ListeningRoundStoryCard } from './ListeningRoundStoryCard';
import type { CanvasPicker } from './canvas-topic-filter';
import { CanvasPositionAsk } from './CanvasPositionAsk';
import { CanvasSourceLine } from './CanvasSourceLine';
import { CanvasRoundPointCard } from './CanvasRoundPointCard';
import { KindBadge } from './KindBadge';
import { TopicChoiceList } from './TopicChoiceList';
import { useTopicOpen } from './use-topic-open';

/**
 * P1772: a picked card scrolls inside its own area, so the buttons under it, the number and Submit stay on screen.
 * It takes the panel's free height rather than a fixed share (founder UAT 2026-12-08).
 */
const CARD_AREA = 'min-h-0 shrink overflow-y-auto'; // D66: it may shrink and scroll but never grows, so Change and Remove stay directly under the card
/** On a phone or a short window the picked topic is one line that opens on a tap, as in the round (P1767). */
const COMPACT = 'max-lg:flex [@media(max-height:700px)]:flex';

export function ListeningTopicPicker({
  topics,
  loading,
  failed,
  onRetry,
  selected,
  viewerId,
  partnerId,
  onSelect,
  onSearching,
  onBackToPick,
  canvas,
  onPositionSet,
}: {
  topics: readonly EligibleRoundTopic[];
  loading: boolean;
  /** D64: the chat's or your own read failed. */
  failed?: boolean;
  onRetry?: () => void;
  selected: EligibleRoundTopic | null;
  viewerId: string;
  /** The picked listener, whose position the point card shows, as in the round. */
  partnerId: string | null;
  onSelect: (topic: EligibleRoundTopic | null) => void;
  /** The search has the keyboard: on a phone the panel gives the list the room. */
  onSearching?: (searching: boolean) => void;
  /** P1857 D118: the list gave way to the picked card (picked, picked again, or the list closed): show it from its top. */
  onBackToPick?: () => void;
  /** P1779: the canvas points both players can open, once a listener is picked. */
  canvas?: CanvasPicker;
  /** P1779: a picked canvas point with no position of yours asks for one; this reports it saved. */
  /** P1779: the Speaker's position on the picked canvas point changed (null: cleared). */
  onPositionSet?: (pointId: string, position: PositionType | null) => void;
}) {
  useLanguage();
  const [changing, setChanging] = useState(false);
  const cardId = useId();
  const [cardOpen, toggleCard] = useTopicOpen(selected?.kind ?? 'point', selected?.id ?? '');
  // Where the focus goes when what was pressed is gone: Change after a pick or a closed list; after Remove (D66) the list
  // takes it itself (its search, or its heading's group when there is none).
  const change = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const [afterRemove, setAfterRemove] = useState(false);
  useEffect(() => {
    if (selected) setAfterRemove(false);
    if (!refocus.current || changing) return;
    refocus.current = false;
    // P1857 D118: Change stands under the card, so giving it the focus must not scroll a long card's top out of sight.
    change.current?.focus({ preventScroll: true });
    onBackToPick?.();
  }, [changing, selected, onBackToPick]);
  // The picked one can go while its list is open (a canvas point the new listener cannot open).
  useEffect(() => { if (!selected) setChanging(false); }, [selected]);
  if (!selected || changing) {
    return (
      <TopicChoiceList
        topics={topics}
        loading={loading}
        failed={failed}
        onRetry={onRetry}
        canvas={canvas}
        viewerId={viewerId}
        changing={changing && selected !== null}
        focusOnMount={afterRemove}
        onSearching={onSearching}
        onClose={() => { refocus.current = true; setChanging(false); }}
        onPick={(t) => {
          refocus.current = t !== null || changing;
          setChanging(false);
          onSelect(t);
        }}
      />
    );
  }
  // Founder UAT (2026-12-04): every picked point, public or private, is its full card, and only a story stayed one line.
  // The founder reversed that on 2026-12-07 (P1778 UAT 1): a picked story is its full card too.
  // P1779: a canvas point is read and written through its canvas (the standard card with canvas bindings), under one
  // line naming its canvas, version and box; one still needing your position shows the ask in place of the card.
  const asksPosition = Boolean(selected.canvas) && selected.hasPosition === false;
  return (
    <div data-testid="listening-topic-selected" data-picked="" className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-2 max-lg:flex-none [@media(max-height:700px)]:flex-none">
      {selected.canvas && <CanvasSourceLine source={{ ...selected.canvas, title: selected.canvas.title }} />}
      {asksPosition ? (
        <CanvasPositionAsk key={selected.id} topic={selected} viewerId={viewerId} onSaved={(position) => onPositionSet?.(selected.id, position)} />
      ) : (
        <>
          <button
            type="button"
            data-testid="listening-topic-selected-line"
            aria-expanded={cardOpen}
            aria-controls={cardId}
            onClick={toggleCard}
            className={`hidden min-h-10 w-full shrink-0 items-center rounded-lg border bg-white px-3 text-left text-sm shadow-sm ${COMPACT}`}
          >
            <KindBadge kind={selected.kind} />
            <span className="min-w-0 flex-1 truncate">{selected.label}</span>
            <TopicOpenMark open={cardOpen} />
          </button>
          <div id={cardId} data-testid="listening-topic-card-area" className={`${CARD_AREA} ${cardOpen ? '' : 'max-lg:hidden [@media(max-height:700px)]:hidden'}`}>
            {selected.canvas
              ? <CanvasRoundPointCard key={selected.id} viewerId={viewerId} point={{ id: selected.id, text: selected.label, visibility: selected.visibility === 'public' ? 'public' : 'private', canvas: selected.canvas, position: selected.myPosition ?? null }} onChange={(position) => onPositionSet?.(selected.id, position)} />
              : selected.kind === 'point'
              ? <ListeningRoundPointCard pointId={selected.id} viewerId={viewerId} ownerId={partnerId} fallbackText={selected.label} />
              : <ListeningRoundStoryCard storyId={selected.id} viewerId={viewerId} fallbackText={selected.label} />}
          </div>
        </>
      )}
      {/* Below the card, side by side, as the buttons under a point draft (founder, P1772). */}
      <div className="flex shrink-0 items-center justify-end gap-2">
        <Button ref={change} type="button" variant="outline" data-testid="listening-topic-change" onClick={() => setChanging(true)} className="min-h-10">
          {LISTENING_GAME_UI.changeTopic}
        </Button>
        <Button
          type="button"
          variant="outline"
          data-testid="listening-topic-remove"
          onClick={() => {
            setAfterRemove(true);
            onSelect(null);
          }}
          className="min-h-10"
        >
          {LISTENING_GAME_UI.removeTopic}
        </Button>
      </div>
    </div>
  );
}
