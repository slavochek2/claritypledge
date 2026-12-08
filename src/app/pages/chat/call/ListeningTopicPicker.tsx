/**
 * @file ListeningTopicPicker.tsx
 * @description P1725 (UAT round 2): the optional point-or-story choice for a listening round.
 * A single button in the draft panel; pressing it opens a search and its list in the same place (as /live's
 * picker does, founder P1767): the panel stays, and only the list scrolls. Once a topic is
 * chosen, a point or a story shows as its full card (P1772; a story from P1778 UAT 1), with Change and
 * Remove side by side under it. Change, then closing the list, keeps the choice; Remove brings back the list button, focused.
 */
import type { PositionType } from '@/app/types';
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { ChevronDown, Plus, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { ListeningRoundPointCard } from './ListeningRoundPointCard';
import { ListeningRoundStoryCard } from './ListeningRoundStoryCard';
import { CanvasTopicGroups } from './CanvasTopicGroups';
import { filterCanvasTopics, type CanvasPicker } from './canvas-topic-filter';
import { CanvasPositionAsk } from './CanvasPositionAsk';
import { CanvasSourceLine } from './CanvasSourceLine';
import { CanvasRoundPointCard } from './CanvasRoundPointCard';

function KindBadge({ kind }: { kind: EligibleRoundTopic['kind'] }) {
  return (
    <span className="mr-1.5 shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
      {kind}
    </span>
  );
}

/**
 * Escape, from inside the search, closes it and goes no further (so the call panel stays open).
 */
function useSheetEscape(sheet: RefObject<HTMLDivElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close.current();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [sheet]);
}

function PickerSheet({
  topics,
  loading,
  canvas,
  viewerId,
  onPick,
  onClose,
}: {
  topics: readonly EligibleRoundTopic[];
  loading: boolean;
  canvas?: CanvasPicker;
  viewerId: string;
  onPick: (topic: EligibleRoundTopic) => void;
  onClose: () => void;
}) {
  const [query, setQueryState] = useState('');
  const setQuery = (q: string) => {
    setQueryState(q);
    canvas?.onQueryChange(q);
  };
  const sheet = useRef<HTMLDivElement>(null);
  useSheetEscape(sheet, onClose);
  // The search starts empty each time it opens, so the server search does too.
  const onQueryChange = canvas?.onQueryChange;
  useEffect(() => () => onQueryChange?.(''), [onQueryChange]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return topics;
    const tag = q.replace(/^#/, '');
    return topics.filter((t) => t.label.toLowerCase().includes(q) || (t.tags ?? []).some((x) => x.toLowerCase() === tag));
  }, [topics, query]);
  // P1779: a point already among the chat's topics is listed once, there.
  const canvasShown = useMemo(
    () => (canvas ? filterCanvasTopics(canvas, query, new Set(topics.filter((t) => t.kind === 'point').map((t) => t.id))) : []),
    [canvas, query, topics],
  );
  const nothing = filtered.length === 0 && canvasShown.length === 0;
  const stillLoading = loading || Boolean(canvas?.loading);
  return (
    <div
      data-testid="listening-topic-sheet"
      role="group"
      aria-label={LISTENING_GAME_UI.searchTopics}
      ref={sheet}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-white"
    >
      <div className="flex h-12 shrink-0 items-center gap-1.5 border-b px-1">
        <label className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-2">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="sr-only">{LISTENING_GAME_UI.searchTopics}</span>
          <input
            data-testid="listening-topic-search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={LISTENING_GAME_UI.searchTopics}
            className="min-w-0 flex-1 bg-transparent text-base outline-none md:text-sm"
          />
        </label>
        <button
          type="button"
          aria-label={LISTENING_GAME_UI.closeSearch}
          onClick={onClose}
          className="inline-flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto p-2">
        {stillLoading && nothing && (
          <li className="p-3 text-sm text-muted-foreground" data-testid="listening-topic-loading">{LISTENING_GAME_UI.loadingTopics}</li>
        )}
        {!stillLoading && nothing && !canvas?.failed && (
          <li className="p-3 text-sm text-muted-foreground">{LISTENING_GAME_UI.noTopicsFound}</li>
        )}
        {filtered.map((t) => (
          <li key={`${t.kind}:${t.id}`}>
            <button
              type="button"
              data-testid={`listening-topic-${t.kind}-${t.id}`}
              onClick={() => onPick(t)}
              className="flex min-h-11 w-full items-start rounded-lg px-2.5 py-2 text-left text-sm hover:bg-blue-50"
            >
              <KindBadge kind={t.kind} />
              <span className="line-clamp-2 min-w-0 flex-1">{t.label}</span>
            </button>
          </li>
        ))}
        {canvas?.failed && (
          <li role="status" data-testid="listening-canvas-failed" className="flex items-center justify-between gap-2 p-3 text-sm text-muted-foreground">
            {LISTENING_GAME_UI.canvasPointsFailed}
            {canvas.onRetry && (
              <Button type="button" variant="outline" size="sm" data-testid="listening-canvas-retry" onClick={canvas.onRetry}>{LISTENING_GAME_UI.canvasPointsRetry}</Button>
            )}
          </li>
        )}
        {canvas && (
          <CanvasTopicGroups topics={canvasShown} viewerId={viewerId} onPick={onPick} onLoadMore={!query.trim() && canvas.hasMore ? canvas.onLoadMore : undefined} />
        )}
      </ul>
    </div>
  );
}

/**
 * P1772: a picked card scrolls inside its own area, so the buttons under it, the number and Submit stay on screen.
 * It takes the panel's free height rather than a fixed share (founder UAT 2026-12-08).
 */
const CARD_AREA = 'min-h-0 flex-1 overflow-y-auto';
/** On a phone or a short window the picked topic is one line that opens on a tap, as in the round (P1767). */
const COMPACT = 'max-sm:flex [@media(max-height:700px)]:flex';

export function ListeningTopicPicker({
  topics,
  loading,
  selected,
  viewerId,
  partnerId,
  onSelect,
  onOpenChange,
  canvas,
  onPositionSet,
}: {
  topics: readonly EligibleRoundTopic[];
  loading: boolean;
  selected: EligibleRoundTopic | null;
  viewerId: string;
  /** The picked listener, whose position the point card shows, as in the round. */
  partnerId: string | null;
  onSelect: (topic: EligibleRoundTopic | null) => void;
  /** The panel gives the open search its room. */
  onOpenChange?: (open: boolean) => void;
  /** P1779: the canvas points both players can open, once a listener is picked. */
  canvas?: CanvasPicker;
  /** P1779: a picked canvas point with no position of yours asks for one; this reports it saved. */
  /** P1779: the Speaker's position on the picked canvas point changed (null: cleared). */
  onPositionSet?: (pointId: string, position: PositionType | null) => void;
}) {
  const [open, setOpenState] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const cardId = useId();
  // A newly picked topic starts as its one line again on a phone.
  const selectedKey = selected ? `${selected.kind}:${selected.id}` : null;
  useEffect(() => setCardOpen(false), [selectedKey]);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };
  // When the search closes, focus goes back to the button that opened it (Add, or Change).
  const trigger = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  // After Remove, the same ref is the list button that comes back.
  useEffect(() => {
    if (!open && refocus.current) {
      refocus.current = false;
      trigger.current?.focus();
    }
  }, [open, selected]);
  const close = () => {
    refocus.current = true;
    setOpen(false);
  };
  if (open) {
    return (
      <PickerSheet
        topics={topics}
        loading={loading}
        canvas={canvas}
        viewerId={viewerId}
        onClose={close}
        onPick={(t) => {
          onSelect(t);
          close();
        }}
      />
    );
  }
  if (selected) {
    // Founder UAT (2026-12-04): every picked point, public or private, is its full card, and only a story stayed one line.
    // The founder reversed that on 2026-12-07 (P1778 UAT 1): a picked story is its full card too.
    // P1779: a canvas point is read and written through its canvas (the standard card with canvas bindings), under one
    // line naming its canvas, version and box; one still needing your position shows the ask in place of the card.
    const asksPosition = Boolean(selected.canvas) && selected.hasPosition === false;
    return (
      <div data-testid="listening-topic-selected" className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-2 max-sm:flex-none [@media(max-height:700px)]:flex-none">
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
              onClick={() => setCardOpen((o) => !o)}
              className={`hidden min-h-10 w-full shrink-0 items-center rounded-lg border bg-white px-3 text-left text-sm shadow-sm ${COMPACT}`}
            >
              <KindBadge kind={selected.kind} />
              <span className="min-w-0 flex-1 truncate">{selected.label}</span>
              <ChevronDown className={`ml-1 h-4 w-4 shrink-0 text-muted-foreground ${cardOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            <div id={cardId} data-testid="listening-topic-card-area" className={`${CARD_AREA} ${cardOpen ? 'max-sm:max-h-[40dvh] [@media(max-height:700px)]:max-h-[30dvh]' : 'max-sm:hidden [@media(max-height:700px)]:hidden'}`}>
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
          <Button ref={trigger} type="button" variant="outline" data-testid="listening-topic-change" onClick={() => setOpen(true)} className="min-h-10">
            {LISTENING_GAME_UI.changeTopic}
          </Button>
          <Button
            type="button"
            variant="outline"
            data-testid="listening-topic-remove"
            onClick={() => {
              refocus.current = true;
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
  return (
    // Optional, so secondary: blue-bordered and a little down from the header (founder, P1767).
    <Button ref={trigger} type="button" variant="outline" data-testid="listening-topic-open" onClick={() => setOpen(true)} className="mx-auto mt-10 min-h-10 w-fit shrink-0 [@media(max-height:700px)]:mt-0">
      <Plus className="h-4 w-4" aria-hidden="true" />
      {LISTENING_GAME_UI.addTopic}
    </Button>
  );
}
