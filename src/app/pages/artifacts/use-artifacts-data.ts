/**
 * @file use-artifacts-data.ts
 * @description P1545 WP3: loads everything the Artifacts page lists and hands it to the view model.
 *
 * One hook for every list (Drafts, Sent, Received, Mine, Shared with me). Letters sent to you come from
 * `getAllReceivedLetters` (paged, no 20-row cap); `getInboxItems` (a capped mixed list) is read only for sender
 * activity, which only tops up the sent letters' done counts. That read is a refinement: the deliveries already give
 * the done count and what is new on a sent letter (started or finished and unread), so it belongs to no list's success rule. Each source settles on its own, so one slow
 * or failing service never blanks another list; a list errors only when its source failed and nothing was ever
 * loaded for it, and says "some could not be loaded" when a later read failed.
 *
 * Refreshes quietly every 15 s while the tab is visible and on focus (today's inbox/sent behaviour):
 * a failed quiet refresh keeps what is on screen and marks the tab "partial" (a small retry line).
 * The sent letters and their deliveries come from the throwing readers: an empty answer from the
 * tolerant ones could be a failure, and a letter whose recipients are unknown must never offer Delete.
 * A poll tick skips a source whose previous load is still in flight (a slow source must be allowed to finish);
 * an explicit refresh always starts a new request and supersedes it. Each source carries a request generation: only the newest request may write, so a slow older
 * response can never bring back a row a newer refresh already removed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '@/i18n/use-language';
import { docsService } from '@/app/data/docs-service';
import { getAllReceivedLetters, getAllSentLettersOrThrow, getDeliveriesForLettersOrThrow, getInboxItems, getUnreadExplainBackCountsByDelivery } from '@/app/data/letters-service';
import { canvasService, type CanvasSharedWithMe, type MyCanvasRow } from '@/app/data/canvas-service';
import { listMyCanvasDraftState, type CanvasDraftState } from '@/app/data/canvas-open-drafts';
import { buildArtifacts, type ArtifactList, type ArtifactRow, type SentLetter } from './artifacts-view-model';
import type { ClarityDoc, InboxItem, LetterDelivery } from '@/app/types';

const POLL_MS = 15_000;

export type ListStatus = 'loading' | 'ready' | 'error';

export interface ListData {
  status: ListStatus;
  rows: ArtifactRow[];
  /** Ready, but its source failed on a later read: the list may be missing items. */
  partial: boolean;
  /** The source of this list has not answered yet; rows already loaded are shown meanwhile. */
  pending: boolean;
}

interface Sources {
  docs: ClarityDoc[] | null;
  sent: { letters: SentLetter[]; deliveries: Record<string, LetterDelivery[]>; newByDelivery: Record<string, number> } | null;
  myCanvases: MyCanvasRow[] | null;
  /** The owner's open canvas drafts and the newest published number of each canvas, from ONE versions read (3c X14): a Mine row leads with its number, a draft offers Open draft / Discard draft. */
  openDrafts: CanvasDraftState | null;
  received: InboxItem[] | null;
  /** Sender-side activity on my own letters (the capped mixed inbox list). */
  activity: InboxItem[] | null;
  sharedCanvases: CanvasSharedWithMe[] | null;
}

const EMPTY: Sources = { docs: null, sent: null, myCanvases: null, openDrafts: null, received: null, activity: null, sharedCanvases: null };

/** `null` = not settled yet, or failed; `failed` tells the two apart. */
type Failed = Partial<Record<keyof Sources, boolean>>;

async function loadSent(userId: string): Promise<NonNullable<Sources['sent']>> {
  const letters = await getAllSentLettersOrThrow(userId);
  const deliveries = letters.length ? await getDeliveriesForLettersOrThrow(letters.map(l => l.id)) : {};
  // Unread explain-backs feed "N new from <name>". A per-row refinement, like the inbox badge it replaces:
  // a failure degrades to "nothing new" and never fails the sent letters.
  let newByDelivery: Record<string, number> = {};
  try {
    const ids = Object.values(deliveries).flat().map(d => d.id);
    newByDelivery = (await getUnreadExplainBackCountsByDelivery(ids)) ?? {};
  } catch {
    newByDelivery = {};
  }
  return { letters, deliveries, newByDelivery };
}

/**
 * `canvasesOpen`: whether the Canvases tab is showing. Its reads (the owner's canvases, and their drafts with the version numbers) feed only the Mine and Drafts
 * lists, never a dot (those come from the letters and from what is shared with me), so while Letters shows they are not read, and opening Canvases reads them once.
 */
export function useArtifactsData(userId: string, userSlug: string | null, canvasesOpen = true): ArtifactsData {
  const [sources, setSources] = useState<Sources>(EMPTY);
  const [failed, setFailed] = useState<Failed>({});
  const [settled, setSettled] = useState<Partial<Record<keyof Sources, boolean>>>({});
  const mounted = useRef(true);
  const userRef = useRef(userId);
  userRef.current = userId;
  const canvasesOpenRef = useRef(canvasesOpen);
  canvasesOpenRef.current = canvasesOpen;
  // Newest request number per source: a response from an older request is dropped.
  const generation = useRef<Partial<Record<keyof Sources, number>>>({});
  // Request number of the load still in flight per source (cleared when that newest request settles).
  const inFlight = useRef<Partial<Record<keyof Sources, number>>>({});
  // Sources with data on screen (loaded at least once for this person): a later failure keeps that value.
  const [loaded, setLoaded] = useState<Partial<Record<keyof Sources, boolean>>>({});

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // `skipInFlight` is for the timer/focus poll: a source whose previous load has not answered yet is left alone,
  // so a slow source is not restarted (and its answer discarded) every tick. An explicit load supersedes.
  const load = useCallback(async (skipInFlight = false, scope: 'all' | 'canvases' = 'all') => {
    const forUser = userId;
    const run = <K extends keyof Sources>(key: K, fn: () => Promise<NonNullable<Sources[K]>>) => {
      if (skipInFlight && inFlight.current[key] !== undefined) return Promise.resolve();
      const mine = (generation.current[key] ?? 0) + 1;
      generation.current[key] = mine;
      inFlight.current[key] = mine;
      const done = () => { if (inFlight.current[key] === mine) inFlight.current = { ...inFlight.current, [key]: undefined }; };
      const current = () => mounted.current && userRef.current === forUser && generation.current[key] === mine;
      return fn().then(
        value => {
          done();
          if (!current()) return;
          setLoaded(prev => (prev[key] ? prev : { ...prev, [key]: true }));
          setSources(prev => ({ ...prev, [key]: value }));
          setFailed(prev => (prev[key] ? { ...prev, [key]: false } : prev));
          setSettled(prev => (prev[key] ? prev : { ...prev, [key]: true }));
        },
        () => {
          done();
          if (!current()) return;
          // A failed read keeps the last good value (if any) and is flagged, so the tab can say items may be missing.
          setFailed(prev => (prev[key] ? prev : { ...prev, [key]: true }));
          setSettled(prev => (prev[key] ? prev : { ...prev, [key]: true }));
        },
      );
    };
    const canvasReads = scope === 'canvases' || canvasesOpenRef.current
      ? [run('myCanvases', () => canvasService.listMyCanvases()), run('openDrafts', () => listMyCanvasDraftState())]
      : [];
    const rest = scope === 'canvases'
      ? []
      : [
          run('docs', () => docsService.getDocsByUserOrThrow(forUser)),
          run('sent', () => loadSent(forUser)),
          run('received', () => getAllReceivedLetters(forUser)),
          run('activity', () => getInboxItems(forUser)),
          run('sharedCanvases', () => canvasService.listSharedWithMe()),
        ];
    await Promise.all([...rest, ...canvasReads]);
  }, [userId]);

  useEffect(() => {
    setLoaded({});
    setSources(EMPTY);
    setFailed({});
    setSettled({});
    // Metered rule 3: a tab that mounts hidden reads nothing; the first visibilitychange below reads it.
    if (document.visibilityState === 'visible') void load();
    const tick = () => { if (document.visibilityState === 'visible') void load(true); };
    const interval = setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [load]);

  // Opening Canvases reads its two sources once (the mount already did when it opened there); hidden, the next visibilitychange reads them.
  const wasOpen = useRef(canvasesOpen);
  useEffect(() => {
    const opened = canvasesOpen && !wasOpen.current;
    wasOpen.current = canvasesOpen;
    if (opened && document.visibilityState === 'visible') void load(true, 'canvases');
  }, [canvasesOpen, load]);

  const language = useLanguage();
  const model = useMemo(
    () =>
      buildArtifacts({
        docs: sources.docs ?? [],
        sentLetters: sources.sent?.letters ?? [],
        deliveriesByLetter: sources.sent?.deliveries ?? {},
        newByDelivery: sources.sent?.newByDelivery ?? {},
        // Received rows only from the paged read; the mixed list contributes sender activity alone.
        inbox: [...(sources.received ?? []), ...(sources.activity ?? []).filter(i => i.type !== 'received')],
        myCanvases: sources.myCanvases ?? [],
        openDrafts: sources.openDrafts?.drafts ?? [],
        publishedSeqs: sources.openDrafts?.newestSeqs ?? undefined,
        sharedCanvases: sources.sharedCanvases ?? [],
        userSlug,
        userId,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- language: the words made inside follow it
    [sources, userSlug, userId, language],
  );

  // `soft`: sources that only decorate the rows (the canvases' open drafts). The list waits for them to settle before it
  // calls itself empty and notes when one failed, but a failed one never makes the list an error and a loaded one never hides a failure of `keys`.
  const listState = (keys: (keyof Sources)[], rows: ArtifactRow[], soft: (keyof Sources)[] = []): ListData => {
    const pending = ![...keys, ...soft].every(k => settled[k]);
    const anyLoaded = keys.some(k => loaded[k]);
    // Spinner only while there is nothing to show yet; once any source has rows, show them and keep the rest pending.
    if (pending && rows.length === 0) return { status: 'loading', rows, partial: false, pending: true };
    const failedCount = keys.filter(k => failed[k]).length;
    // Nothing to show and every source failed: the error state. If anything is on screen, keep it.
    if (!pending && failedCount === keys.length && !anyLoaded) return { status: 'error', rows: [], partial: false, pending: false };
    return { status: 'ready', rows, partial: failedCount > 0 || soft.some(k => failed[k]), pending };
  };

  return {
    lists: {
      drafts: listState(['docs'], model.drafts),
      sent: listState(['sent'], model.sent),
      received: listState(['received'], model.received),
      'canvas-drafts': listState(['openDrafts'], model['canvas-drafts'], ['myCanvases']),
      mine: listState(['myCanvases'], model.mine, ['openDrafts']),
      shared: listState(['sharedCanvases'], model.shared),
    },
    refresh: () => load(),
  };
}

export interface ArtifactsData {
  lists: Record<ArtifactList, ListData>;
  refresh: () => Promise<void>;
}
