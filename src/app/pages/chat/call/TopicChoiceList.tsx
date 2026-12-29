/**
 * @file TopicChoiceList.tsx
 * @description P1857 D55: what a request to listen is about, "What about? (optional)": a search over the chat's points and
 * stories, the public points you took a position on (D76), your own public stories and the canvas points (P1779). There is no row for "nothing" (D63): Send works with
 * nothing picked. D64: both sources loaded and empty says "You have no stories or points yet" with no search field; a
 * read that failed says so with Try again, and what the other source found stays usable. The search reads a story's
 * whole text. The panel scrolls, and the search stays at its top. Round 7, D94: under headings, "In this chat", "Your stories",
 * "Your points", each only when it has something, then each canvas, folded (CanvasTopicGroups.tsx).
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSoftKeyboardInset } from '@/hooks/use-soft-keyboard-inset';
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
  return topics.filter((t) => (t.text ?? t.label).toLowerCase().includes(q) || (t.tags ?? []).some((x) => x.toLowerCase() === tag));
}

/** D64: a source that could not be read says so and offers Try again. */
function ReadFailed({ testId, text, onRetry }: { testId: string; text: string; onRetry?: () => void }) {
  useLanguage();
  return (
    <li role="status" data-testid={`listening-${testId}-failed`} className="flex items-center justify-between gap-2 p-3 text-sm text-muted-foreground">
      {text}
      {onRetry && (
        <Button type="button" variant="outline" size="sm" data-testid={`listening-${testId}-retry`} onClick={onRetry}>{LISTENING_GAME_UI.canvasPointsRetry}</Button>
      )}
    </li>
  );
}

function FailedReads({ topics, canvas, onRetry, onCanvasRetry }: { topics?: boolean; canvas?: boolean; onRetry?: () => void; onCanvasRetry?: () => void }) {
  useLanguage();
  return (
    <>
      {topics && <ReadFailed testId="topics" text={LISTENING_GAME_UI.topicsFailed} onRetry={onRetry} />}
      {canvas && <ReadFailed testId="canvas" text={LISTENING_GAME_UI.canvasPointsFailed} onRetry={onCanvasRetry} />}
    </>
  );
}

/** Round 7, D94: the list's headings in their order, each with what it holds (an empty one is not drawn). A topic the
 *  reader did not mark as your own was shared in this chat. */
/** A press on a button in the list does not move the focus (the click still happens). */
const keepSearchFocus = (e: MouseEvent) => { if ((e.target as Element).closest('button')) e.preventDefault(); };

function topicSections(topics: readonly EligibleRoundTopic[]) {
  const own = (kind: EligibleRoundTopic['kind']) => topics.filter((t) => t.from === 'own' && t.kind === kind);
  return [
    { key: 'chat', heading: LISTENING_GAME_UI.topicsInThisChat, topics: topics.filter((t) => t.from !== 'own') },
    { key: 'stories', heading: LISTENING_GAME_UI.topicsYourStories, topics: own('story') },
    { key: 'points', heading: LISTENING_GAME_UI.topicsYourPoints, topics: own('point') },
  ].filter((s) => s.topics.length > 0);
}

function TopicSection({ id, heading, topics, onPick }: { id: string; heading: string; topics: readonly EligibleRoundTopic[]; onPick: (topic: EligibleRoundTopic) => void }) {
  return (
    <li data-testid={`listening-topic-group-${id}`}>
      <p className="px-2.5 pb-1 pt-3 text-xs font-semibold text-muted-foreground first:pt-1">{heading}</p>
      <ul>
        {topics.map((t) => (
          <li key={`${t.kind}:${t.id}`}>
            <button type="button" data-testid={`listening-topic-${t.kind}-${t.id}`} onClick={() => onPick(t)} className="flex min-h-11 w-full items-start rounded-lg px-2.5 py-2 text-left text-sm hover:bg-blue-50">
              <KindBadge kind={t.kind} />
              <span className="line-clamp-2 min-w-0 flex-1">{t.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </li>
  );
}

/** A search without a hit says so, unless reads failed and there was nothing to search. */
const searched = (hasQuery: boolean, unread: boolean, topics: readonly EligibleRoundTopic[], canvas: CanvasPicker | undefined) => hasQuery && (!unread || topics.length > 0 || (canvas?.topics.length ?? 0) > 0);

/** Nothing listed yet: still loading, or no hit for what was typed. */
function NothingListed({ loading, hasQuery }: { loading: boolean; hasQuery: boolean }) {
  useLanguage();
  if (loading) return <li className="p-3 text-sm text-muted-foreground" data-testid="listening-topic-loading">{LISTENING_GAME_UI.loadingTopics}</li>;
  return hasQuery ? <li className="p-3 text-sm text-muted-foreground">{LISTENING_GAME_UI.noTopicsFound}</li> : null;
}

export function TopicChoiceList({ topics, loading, failed, onRetry, canvas, viewerId, changing, focusOnMount, onPick, onClose, onSearching }: {
  topics: readonly EligibleRoundTopic[];
  loading: boolean;
  /** D64: the chat's or your own read failed; what the other found is listed. */
  failed?: boolean;
  onRetry?: () => void;
  canvas?: CanvasPicker;
  viewerId: string;
  /** Opened by Change over a picked point or story: that one is still the choice, and the list can be closed. */
  changing: boolean;
  /** D66: after Remove the focus goes to the search (or to this group when there is none). */
  focusOnMount?: boolean;
  onPick: (topic: EligibleRoundTopic | null) => void;
  onClose: () => void;
  /** The search has the keyboard: on a phone the panel gives the list the room. */
  onSearching?: (searching: boolean) => void;
}) {
  const language = useLanguage();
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
  const focusAtMount = useRef(focusOnMount);
  useEffect(() => { if (focusAtMount.current) (field.current ?? list.current)?.focus(); }, []);
  // Pressing a row or a heading leaves the focus in the search: a blur would bring a phone's Send bar back (`onSearching`),
  // the list would move under the pointer and the press would miss (P1857 round 7's walk). The click still lands.
  useEffect(() => {
    const el = list.current;
    el?.addEventListener('mousedown', keepSearchFocus);
    return () => el?.removeEventListener('mousedown', keepSearchFocus);
  }, []);
  // The search starts empty each time the list shows, so the server search does too; and it no longer has the keyboard.
  const searching = useRef(onSearching);
  searching.current = onSearching;
  useEffect(() => () => { onQueryChange?.(''); searching.current?.(false); }, [onQueryChange]);
  const shown = useMemo(() => matching(topics, query), [topics, query]);
  // P1779: a point already among the chat's topics is listed once, there.
  const canvasShown = useMemo(
    () => (canvas ? filterCanvasTopics(canvas, query, new Set(topics.filter((t) => t.kind === 'point').map((t) => t.id))) : []),
    // The search matches the canvas box titles, which follow the language (filterCanvasTopics reads them itself).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canvas, query, topics, language],
  );
  const nothing = shown.length === 0 && canvasShown.length === 0;
  const stillLoading = loading || Boolean(canvas?.loading);
  const hasQuery = query.trim() !== '';
  const unread = Boolean(failed || canvas?.failed);
  // D64: both sources loaded, none failed, nothing listed and no search typed: nothing to search.
  const empty = !stillLoading && !unread && nothing && !hasQuery;
  return (
    <div ref={list} role="group" aria-label={LISTENING_GAME_UI.whatAbout} data-testid="listening-topic-choice" tabIndex={-1} className="flex flex-none flex-col gap-2 outline-none">
      <p className="text-sm font-medium text-foreground">{LISTENING_GAME_UI.whatAbout}</p>
      {empty ? (
        <p data-testid="listening-topic-empty" className="text-sm text-muted-foreground">{LISTENING_GAME_UI.noTopicsYet}</p>
      ) : (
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
          {nothing && <NothingListed loading={stillLoading} hasQuery={searched(hasQuery, unread, topics, canvas)} />}
          {topicSections(shown).map((s) => <TopicSection key={s.key} id={s.key} heading={s.heading} topics={s.topics} onPick={onPick} />)}
          <FailedReads topics={failed} canvas={canvas?.failed} onRetry={onRetry} onCanvasRetry={canvas?.onRetry} />
          {canvas && (
            <CanvasTopicGroups topics={canvasShown} viewerId={viewerId} onPick={onPick} searching={hasQuery} onLoadMore={!hasQuery && canvas.hasMore ? canvas.onLoadMore : undefined} />
          )}
        </ul>
      </div>
      )}
    </div>
  );
}
