/**
 * @file TopicChoiceList.tsx
 * @description P1857 D55: what a request to listen is about. "Nothing specific" stands first and is chosen already, so
 * Send is one press; under it a search over the chat's points and stories, your own public stories and the canvas points
 * (P1779). It stands while the list loads or fails. The panel scrolls, and the search stays at its top.
 */
import { useEffect, useMemo, useRef, useState, type Ref, type RefObject } from 'react';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSoftKeyboardInset } from '@/hooks/use-soft-keyboard-inset';
import { cn } from '@/lib/utils';
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { CanvasTopicGroups } from './CanvasTopicGroups';
import { filterCanvasTopics, type CanvasPicker } from './canvas-topic-filter';
import { KindBadge } from './KindBadge';

/** Escape, from inside the list opened by Change, closes it and goes no further (so the call panel stays open). */
function useListEscape(list: RefObject<HTMLDivElement | null>, onClose: (() => void) | undefined) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || !close.current) return;
      e.stopPropagation();
      close.current();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [list]);
}

/** Android's Back puts the keyboard away and leaves the focus in the field. The search is over then, so it gives the focus up. */
function useBlurWithKeyboard(field: RefObject<HTMLInputElement | null>) {
  const keyboardUp = useSoftKeyboardInset() > 0;
  const was = useRef(keyboardUp);
  useEffect(() => {
    if (was.current && !keyboardUp) field.current?.blur();
    was.current = keyboardUp;
  }, [keyboardUp, field]);
}

function matching(topics: readonly EligibleRoundTopic[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return topics;
  const tag = q.replace(/^#/, '');
  return topics.filter((t) => t.label.toLowerCase().includes(q) || (t.tags ?? []).some((x) => x.toLowerCase() === tag));
}

function NothingSpecific({ chosen, onPick, buttonRef }: { chosen: boolean; onPick: () => void; buttonRef: Ref<HTMLButtonElement> }) {
  return (
    <button
      ref={buttonRef}
      type="button"
      data-testid="listening-topic-none"
      aria-pressed={chosen}
      onClick={onPick}
      className={cn('flex min-h-11 w-full shrink-0 items-center gap-2 rounded-xl border px-3 text-left text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', chosen ? 'border-blue-600 bg-blue-50' : 'bg-white hover:bg-blue-50')}
    >
      <span className="min-w-0 flex-1">{LISTENING_GAME_UI.nothingSpecific}</span>
      <span aria-hidden="true" className={cn('h-5 w-5 shrink-0 rounded-full', chosen ? 'border-[6px] border-blue-600' : 'border-2 border-gray-300')} />
    </button>
  );
}

export function TopicChoiceList({ topics, loading, canvas, viewerId, changing, noneRef, onPick, onClose, onSearching }: {
  topics: readonly EligibleRoundTopic[];
  loading: boolean;
  canvas?: CanvasPicker;
  viewerId: string;
  /** Opened by Change over a picked point or story: that one is still the choice, and the list can be closed. */
  changing: boolean;
  noneRef: Ref<HTMLButtonElement>;
  onPick: (topic: EligibleRoundTopic | null) => void;
  onClose: () => void;
  /** The search has the keyboard: on a phone the panel gives the list the room. */
  onSearching?: (searching: boolean) => void;
}) {
  const [query, setQueryState] = useState('');
  const onQueryChange = canvas?.onQueryChange;
  const setQuery = (q: string) => {
    setQueryState(q);
    onQueryChange?.(q);
  };
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useBlurWithKeyboard(field);
  useListEscape(list, changing ? onClose : undefined);
  // The search starts empty each time the list shows, so the server search does too; and it no longer has the keyboard.
  const searching = useRef(onSearching);
  searching.current = onSearching;
  useEffect(() => () => { onQueryChange?.(''); searching.current?.(false); }, [onQueryChange]);
  const shown = useMemo(() => matching(topics, query), [topics, query]);
  // P1779: a point already among the chat's topics is listed once, there.
  const canvasShown = useMemo(
    () => (canvas ? filterCanvasTopics(canvas, query, new Set(topics.filter((t) => t.kind === 'point').map((t) => t.id))) : []),
    [canvas, query, topics],
  );
  const nothing = shown.length === 0 && canvasShown.length === 0;
  const stillLoading = loading || Boolean(canvas?.loading);
  return (
    <div ref={list} role="group" aria-label={LISTENING_GAME_UI.whatAbout} data-testid="listening-topic-choice" className="flex flex-none flex-col gap-2">
      <p className="text-sm font-medium text-foreground">{LISTENING_GAME_UI.whatAbout}</p>
      <NothingSpecific chosen={!changing} onPick={() => onPick(null)} buttonRef={noneRef} />
      <div data-testid="listening-topic-sheet" className="flex flex-col rounded-xl border bg-white">
        <div className="sticky -top-3 z-10 flex h-12 shrink-0 items-center gap-1.5 rounded-t-xl border-b bg-white px-1">
          <label className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-2">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="sr-only">{LISTENING_GAME_UI.searchTopics}</span>
            <input
              ref={field}
              data-testid="listening-topic-search"
              autoFocus={changing}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => onSearching?.(true)}
              onBlur={() => onSearching?.(false)}
              placeholder={LISTENING_GAME_UI.searchTopics}
              className="min-w-0 flex-1 bg-transparent text-base outline-none md:text-sm"
            />
          </label>
          {changing && (
            <button type="button" aria-label={LISTENING_GAME_UI.closeSearch} onClick={onClose} className="inline-flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <ul className="p-2">
          {stillLoading && nothing && (
            <li className="p-3 text-sm text-muted-foreground" data-testid="listening-topic-loading">{LISTENING_GAME_UI.loadingTopics}</li>
          )}
          {!stillLoading && nothing && !canvas?.failed && (
            <li className="p-3 text-sm text-muted-foreground">{LISTENING_GAME_UI.noTopicsFound}</li>
          )}
          {shown.map((t) => (
            <li key={`${t.kind}:${t.id}`}>
              <button type="button" data-testid={`listening-topic-${t.kind}-${t.id}`} onClick={() => onPick(t)} className="flex min-h-11 w-full items-start rounded-lg px-2.5 py-2 text-left text-sm hover:bg-blue-50">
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
    </div>
  );
}
