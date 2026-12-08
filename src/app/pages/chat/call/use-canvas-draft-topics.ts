/**
 * @file use-canvas-draft-topics.ts
 * @description P1779: the draft panel's canvas half. Lists the canvas points for the picked listener, resolves a
 * picked canvas point, drops it when the new listener cannot open its canvas, and holds the start until you have a
 * position on it (D3).
 */
import type { PositionType } from '@/app/types';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { listCanvasRoundPoints, type EligibleRoundTopic } from '@/app/data/call-listening-game';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { CanvasPicker } from './canvas-topic-filter';
import { useCanvasRoundPoints } from './use-canvas-round-points';

type DraftGame = Pick<ListeningGameState, 'draftPartnerId' | 'draftPointId' | 'draftCanvasId' | 'selectDraftTopic'>;

export function useCanvasDraftTopics(conversationId: string, game: DraftGame) {
  const [query, setQuery] = useState('');
  // P1779: positions the Speaker set or cleared on a picked point since the list was read (null: cleared).
  const [positioned, setPositioned] = useState<ReadonlyMap<string, PositionType | null>>(new Map());
  const [picked, setPicked] = useState<EligibleRoundTopic | null>(null);
  const points = useCanvasRoundPoints(conversationId, game.draftPartnerId, query);
  const { draftPointId, draftCanvasId, selectDraftTopic } = game;

  // Remember the picked canvas row: it may come from a server search no longer on screen.
  const all = useMemo(() => [...points.topics, ...(points.searchHits ?? [])], [points.topics, points.searchHits]);
  const found = draftCanvasId ? all.find((t) => t.id === draftPointId && t.canvas?.id === draftCanvasId) ?? null : null;
  useEffect(() => {
    // Fills in a pick not made through pick(); a row recorded at click time is kept as it was.
    if (found) setPicked((prev) => (prev && prev.id === found.id && prev.canvas?.id === found.canvas?.id ? prev : found));
  }, [found]);

  // A new listener reads the list again: a picked canvas point they cannot open is dropped. Not on the first page
  // while more exist: the server is asked for it by its words. A failed read drops nothing (the server checks again
  // at start).
  const pickedLabel = picked?.label ?? null;
  const { draftPartnerId } = game;
  useEffect(() => {
    if (!draftCanvasId || !draftPointId || points.loading || points.failed) return;
    const here = (list: readonly EligibleRoundTopic[]) => list.some((t) => t.id === draftPointId && t.canvas?.id === draftCanvasId);
    if (here(points.topics)) return;
    const drop = () => { selectDraftTopic(null, null, null); setPicked(null); };
    if (!points.hasMore) { drop(); return; }
    // Past the first page with no remembered words (the panel was mounted again): keep it; the server checks at start.
    if (!pickedLabel || !draftPartnerId) return;
    let alive = true;
    listCanvasRoundPoints({ conversationId, listenerId: draftPartnerId, query: pickedLabel }).then(
      // More matches than one page can say nothing: keep it, and the server checks at start.
      (r) => { if (alive && !r.hasMore && !here(r.topics)) drop(); },
      () => undefined,
    );
    return () => { alive = false; };
  }, [conversationId, draftPartnerId, draftCanvasId, draftPointId, pickedLabel, points.loading, points.failed, points.hasMore, points.topics, selectDraftTopic]);

  const selectedRaw = draftCanvasId && picked && picked.id === draftPointId && picked.canvas?.id === draftCanvasId ? picked : null;
  const changed = selectedRaw && positioned.has(selectedRaw.id) ? positioned.get(selectedRaw.id) ?? null : undefined;
  const selected = selectedRaw && changed !== undefined ? { ...selectedRaw, hasPosition: changed !== null, myPosition: changed } : selectedRaw;

  // The picked row is kept at click time: closing the sheet clears the search, and with it a server search hit.
  const pick = useCallback((chosen: EligibleRoundTopic | null) => {
    // A chat point that is also on a canvas both can open is listed once, as a chat point; it starts as the canvas
    // point, which the canvas rule admits even when the chat rule would not (shared before the listener joined).
    // Its position comes from the chat list, not from the canvas list read earlier (that may predate a position taken
    // since), so a promoted chat point never asks again.
    const onCanvas = chosen && chosen.kind === 'point' && !chosen.canvas ? all.find((c) => c.id === chosen.id && c.canvas) : undefined;
    const t = onCanvas ? { ...onCanvas, hasPosition: undefined } : chosen;
    setPicked(t?.canvas ? t : null);
    selectDraftTopic(t?.kind === 'point' ? t.id : null, t?.kind === 'story' ? t.id : null, t?.canvas?.id ?? null);
  }, [selectDraftTopic, all]);

  const notePositionSet = useCallback((pointId: string, position: PositionType | null) => {
    setPositioned((prev) => new Map(prev).set(pointId, position));
  }, []);

  const picker: CanvasPicker | undefined = game.draftPartnerId
    ? {
        topics: points.topics,
        searchHits: points.searchHits,
        hasMore: points.hasMore,
        loading: points.loading,
        failed: points.failed,
        onLoadMore: points.loadMore,
        onRetry: points.retry,
        onQueryChange: setQuery,
      }
    : undefined;

  return { picker, pick, selected, notePositionSet, needsPosition: Boolean(selected && selected.hasPosition === false) };
}
