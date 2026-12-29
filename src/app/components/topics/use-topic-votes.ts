/**
 * @file use-topic-votes.ts
 * @description The voting list's data, shared by /topics and the P1389 close: load, rate, keep a
 * signed-out visitor's stars until sign-in, the photo choice, the order of the rows and the sort.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clearTopicRating,
  getOpenTopics,
  rankTopics,
  rateTopic,
  setMyVotesPublic,
  type OpenTopic,
} from '@/app/data/topic-voting';
import { useMyPhotoChoice } from '@/app/components/topics/use-my-photo-choice';

export type SortBy = 'suggested' | 'mine' | 'average';

type LoadState = { kind: 'loading' } | { kind: 'error' } | {
  kind: 'ready';
  topics: OpenTopic[];
  /** Whose ratings these are: null when read signed out. */
  readBy: string | null;
};

interface TopicVotesOptions {
  user: { id: string } | null | undefined;
  authLoading: boolean;
  /** Where the stars a signed-out visitor tapped are kept. */
  readGuest: () => Record<string, number>;
  writeGuest: (v: Record<string, number>) => void;
}

export function useTopicVotes({ user, authLoading, readGuest, writeGuest }: TopicVotesOptions) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  // Taps not yet confirmed by the server, laid OVER fetched data: a refetch that left
  // before a later tap can never wipe that tap, and a failed save rolls back.
  const [pending, setPending] = useState<Record<string, number | null>>(() => readGuest());
  // Sorting is the viewer's choice and is applied once per choice, so rows never move under a tap.
  const [sortBy, setSortBy] = useState<SortBy>('suggested');
  const [sortedIds, setSortedIds] = useState<string[] | null>(null);
  const loadSeq = useRef(0);

  const readBy = user?.id ?? null;
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const topics = await getOpenTopics().catch(() => null);
    if (seq !== loadSeq.current) return;
    // A failed REFRESH keeps what is on screen; only a failed first load shows the error.
    setState((s) => (topics ? { kind: 'ready', topics, readBy } : s.kind === 'ready' ? s : { kind: 'error' }));
  }, [readBy]);

  const { showPhoto, togglePhoto } = usePhotoChoice({ state, userId: user?.id, load });

  // Signed in now with stars tapped while signed out: once this person's own votes have
  // loaded, save the stars with their existing photo choice (hidden if any vote is hidden),
  // keep any that failed for the next try, then reload.
  // Signing in elsewhere leaves the signed-out list on screen for a moment: it says nothing about what they rated.
  const signedInLoaded = state.kind === 'ready' && !!user && state.readBy === user.id && !authLoading;
  useEffect(() => {
    if (!signedInLoaded || state.kind !== 'ready') return;
    const g = readGuest();
    // Never overwrite a rating this account already has: the stars may be someone else's.
    const rated = new Set(state.topics.filter((t) => t.myRating !== null).map((t) => t.id));
    const ids = Object.keys(g).filter((id) => !rated.has(id));
    if (!Object.keys(g).length) return;
    if (!ids.length) {
      writeGuest({});
      setPending((p) => Object.fromEntries(Object.entries(p).filter(([id]) => !(id in g))));
      return;
    }
    const isPublic = !state.topics.some((t) => t.myIsPublic === false);
    writeGuest({});
    Promise.all(ids.map(async (id) => [id, await rateTopic(id, g[id], isPublic).catch(() => false)] as const)).then((done) => {
      const failed = Object.fromEntries(done.filter(([, ok]) => !ok).map(([id]) => [id, g[id]]));
      writeGuest(failed);
      setPending((p) => Object.fromEntries(Object.entries(p).filter(([id]) => !(id in g) || id in failed)));
      load();
    });
    // Runs once per sign-in; state changes after the reload must not re-fire it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedInLoaded]);

  // Reload when sign-in state settles: what comes back depends on who is asking.
  useEffect(() => {
    if (!authLoading) load();
  }, [authLoading, user?.id, load]);

  const handleRate = useCallback(
    async (topicId: string, rating: number | null) => {
      setPending((p) => ({ ...p, [topicId]: rating }));
      if (!user) {
        // Signed out: keep the stars on screen and save them after sign-in.
        const { [topicId]: _prev, ...rest } = readGuest();
        writeGuest(rating === null ? rest : { ...rest, [topicId]: rating });
        return true;
      }
      const ok = await (rating === null ? clearTopicRating(topicId) : rateTopic(topicId, rating, showPhoto)).catch(() => false);
      if (ok) await load();
      setPending((p) => {
        if (p[topicId] !== rating) return p; // a later tap on this topic owns the slot
        const { [topicId]: _drop, ...rest } = p;
        return rest;
      });
      return ok;
    },
    [showPhoto, load, user, readGuest, writeGuest],
  );

  const { topics, listed } = useTopicOrder(state, sortedIds);

  const changeSort = (next: SortBy) => {
    setSortBy(next);
    if (next === 'suggested') return setSortedIds(null);
    const key = (t: OpenTopic) => (next === 'mine' ? (t.id in pending ? pending[t.id] : t.myRating) : t.ratingAvg) ?? -1;
    setSortedIds([...topics].sort((a, b) => key(b) - key(a)).map((t) => t.id));
  };

  return { state, setState, load, pending, showPhoto, handleRate, togglePhoto, topics, listed, sortBy, changeSort };
}

/**
 * "Hide my photo". A press stays on screen until its save is answered (the P1950 rule), so a read that was sent before it
 * never puts the old choice back; after that the stored choice shows, or, never chosen, what the person's votes say.
 */
function usePhotoChoice({ state, userId, load }: {
  state: LoadState;
  userId: string | undefined;
  load: () => Promise<void>;
}) {
  const known =
    state.kind === 'ready' && state.readBy === userId && state.topics.some((t) => t.myIsPublic !== null)
      ? !state.topics.some((t) => t.myIsPublic === false)
      : null;
  // P1429: the stored choice wins: it holds even with no votes to read it from.
  const { choice: stored, remember } = useMyPhotoChoice(userId);
  const [pressed, setPressed] = useState<{ userId: string | undefined; next: boolean } | null>(null);
  const person = useRef(userId);
  person.current = userId;
  // One save at a time, in the order pressed: two at once could reach the server the other way round.
  const saves = useRef<Promise<void>>(Promise.resolve());

  const togglePhoto = (next: boolean) => {
    const press = { userId, next };
    setPressed(press);
    saves.current = saves.current.then(async () => {
      const theirs = () => person.current === press.userId; // signed out, or somebody else now: not theirs to change
      if (theirs() && (await setMyVotesPublic(next).catch(() => false)) && theirs()) {
        remember(next);
        void load();
      }
      setPressed((p) => (p === press ? null : p)); // a later press owns the box
    });
  };
  const showPhoto = (pressed && pressed.userId === userId ? pressed.next : null) ?? stored ?? known ?? true;
  return { showPhoto, togglePhoto };
}

/** The rows in their order for this visit (`topics`), and as sorted by the viewer (`listed`). */
function useTopicOrder(state: LoadState, sortedIds: string[] | null) {
  // The order is fixed for the visit: ranked once on first load, so a row never jumps
  // under the finger as votes arrive. A topic added later goes to the top (it is an
  // attendee's, and attendee topics sit above the host's).
  const orderRef = useRef<string[] | null>(null);
  const topics = useMemo(() => {
    if (state.kind !== 'ready') return [];
    const byId = new Map(state.topics.map((t) => [t.id, t]));
    if (!orderRef.current) orderRef.current = rankTopics(state.topics).map((t) => t.id);
    const known = new Set(orderRef.current);
    const fresh = rankTopics(state.topics.filter((t) => !known.has(t.id))).map((t) => t.id);
    orderRef.current = [...fresh, ...orderRef.current.filter((id) => byId.has(id))];
    return orderRef.current.flatMap((id) => byId.get(id) ?? []);
  }, [state]);

  const listed = useMemo(() => {
    if (!sortedIds) return topics;
    const pos = new Map(sortedIds.map((id, i) => [id, i]));
    return [...topics].sort((a, b) => (pos.get(a.id) ?? -1) - (pos.get(b.id) ?? -1));
  }, [topics, sortedIds]);

  return { topics, listed };
}
