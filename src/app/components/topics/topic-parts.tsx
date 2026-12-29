/**
 * @file topic-parts.tsx
 * @description P1347's topic row and "Add a topic" dialog, shared by /topics and the P1389
 * evening close (its topics step). Moved out of topics-page.tsx unchanged so both surfaces
 * show the same stars, faces and dialog.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Plus } from 'lucide-react';
import { useAuth } from '@/auth';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { TopicListWait } from './topic-list-wait';
import { TopicAuthorLine } from './topic-author-line';
import { TopicRowView, type TopicRowProps } from './topic-row';
import { useTopicVotes, type SortBy } from './use-topic-votes';
import { useAddTopic } from './use-add-topic';
import { cn } from '@/lib/utils';

const SIGN_IN_HREF = `/login?redirect=${encodeURIComponent('/topics')}`;
const SIGN_UP_HREF = `/signup?redirect=${encodeURIComponent('/topics')}`;

// ─── Row ─────────────────────────────────────────────────────────────────────


export function TopicRow(props: TopicRowProps) {
  useLanguage();
  return (
    <TopicRowView
      {...props}
      guestSave={(
        <Trans>
          <Link to={SIGN_UP_HREF} className="text-blue-600 hover:text-blue-700">
            Sign up
          </Link>
          {' or '}
          <Link to={SIGN_IN_HREF} className="text-blue-600 hover:text-blue-700">
            log in
          </Link>
          {' to save your rating'}
        </Trans>
      )}
      authorLine={<TopicAuthorLine person={props.topic.author} />}
    />
  );
}

// ─── Add your own (the one input on the page) ───────────────────────────────

/** `secondary`: inside a flow whose main action is elsewhere (the P1389 close's Continue), the
 *  trigger is outlined so it does not compete with it. /topics keeps the solid blue. */
export function AddYourOwn({ onAdded, secondary = false }: { onAdded: () => Promise<void>; secondary?: boolean }) {
  useLanguage();
  const { user, open, setOpen, title, setTitle, extra, setExtra, anonymous, setAnonymous, status, setStatus, close, submit } =
    useAddTopic(onAdded);

  return (
    <Dialog open={open} onOpenChange={close}>
      <Button type="button" variant={secondary ? 'outline' : 'default'} className={cn('min-h-11 self-start', secondary && 'rounded-full')} onClick={() => setOpen(true)}>
        <Plus className="mr-1 h-4 w-4" aria-hidden /> <Trans>Suggest a topic</Trans>
      </Button>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle><Trans>Suggest a topic</Trans></DialogTitle>
        </DialogHeader>
        {!user ? (
          <p className="text-base text-foreground">
            <Trans><Link to={SIGN_IN_HREF} className="font-medium text-blue-700 underline underline-offset-2">
              Sign in
            </Link>{' '}
            to suggest a topic.</Trans>
          </p>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3" data-testid="add-topic-form">
            {/* Founder (2026-10-04): a topic, then a specific expert — not "a comment or YouTube link". */}
            <label htmlFor="new-topic" className="text-sm font-semibold text-foreground">
              <Trans>Topic</Trans>
            </label>
            <input
              id="new-topic"
              autoFocus
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (status === 'empty') setStatus('idle');
              }}
              maxLength={140}
              placeholder={t`For example: how to disagree well at work`}
              className="min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base"
            />
            <label htmlFor="new-topic-expert" className="text-sm font-semibold text-foreground">
              <Trans>Who knows this topic well? <span className="font-normal text-muted-foreground">(optional)</span></Trans>
            </label>
            <textarea
              id="new-topic-expert"
              value={extra}
              onChange={(e) => {
                setExtra(e.target.value);
                if (status === 'long') setStatus('idle');
              }}
              maxLength={1000}
              rows={3}
              placeholder={t`A name, or a link to a talk, a book or a video.`}
              className="w-full rounded-lg border border-border bg-background p-3 text-base placeholder:italic placeholder:text-gray-400"
            />
            <label className="flex min-h-10 items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} className="h-4 w-4 accent-blue-600" />
              <Trans>Make my suggestion anonymous</Trans>
            </label>
            {status === 'empty' && <p className="text-sm text-red-600"><Trans>Write a topic first.</Trans></p>}
            {status === 'long' && <p className="text-sm text-red-600"><Trans>Keep the expert suggestion under 240 characters.</Trans></p>}
            {status === 'limit' && <p className="text-sm text-red-600"><Trans>You've added 5 topics today. Try again tomorrow.</Trans></p>}
            {status === 'error' && <p className="text-sm text-red-600"><Trans>Not added. Try again in a moment.</Trans></p>}
            <Button type="submit" className="min-h-11 self-end">
              {status === 'sending' ? t`Submitting…` : t`Submit`}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─── The whole voting list (sort, add, rows, hide-my-photo) ───────
/** Stars a signed-out visitor tapped, kept until they sign in, then saved. */
const GUEST_STORE = 'p1347-guest-ratings';
function readGuest(): Record<string, number> {
  try {
    return JSON.parse(sessionStorage.getItem(GUEST_STORE) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}
function writeGuest(v: Record<string, number>) {
  try {
    if (Object.keys(v).length) sessionStorage.setItem(GUEST_STORE, JSON.stringify(v));
    else sessionStorage.removeItem(GUEST_STORE);
  } catch {
    /* storage blocked: the stars still show for this visit */
  }
}

export interface TopicListFooter { total: number }

/**
 * P1347's list, whole: /topics renders it with its pinned bar (`renderFooter`); the P1389
 * close renders it inline with a visible "Show more" at the end of the list (founder: reuse
 * fully, not a slimmed copy). `onProgress` tells a host flow whether this person has rated
 * or added anything yet.
 */
export function TopicVotingList({
  renderFooter,
  onProgress,
  title,
  stickyTop,
}: {
  renderFooter?: (f: TopicListFooter) => ReactNode;
  onProgress?: (p: { rated: boolean; ratedCount: number; added: boolean }) => void;
  /** P1389: a title kept with the list settings at the top while the rows scroll. */
  title?: ReactNode;
  /** P1389: pixels from the top where the title + settings stick (under a fixed header). */
  stickyTop?: number;
}) {
  useLanguage();
  const { user, isLoading: authLoading } = useAuth();
  const { state, setState, load, pending, showPhoto, handleRate, togglePhoto, topics, listed, sortBy, changeSort } =
    useTopicVotes({ user, authLoading, readGuest, writeGuest });

  const [added, setAdded] = useState(false);
  const onAdded = useCallback(async () => { setAdded(true); await load(); }, [load]);
  const ratedCount = topics.filter((t) => (t.id in pending ? pending[t.id] : t.myRating) != null).length;
  const rated = ratedCount > 0;
  useEffect(() => { onProgress?.({ rated, ratedCount, added }); }, [rated, ratedCount, added, onProgress]);
  // Founder (2026-10-05): every topic is on the page, no "Show more" — a vote is a comparison, and
  // rows behind a button were never seen, so the first page won by position, not preference.
  const footer: TopicListFooter = { total: topics.length };

  const pinned = stickyTop !== undefined;
  const sortControl = (
    <label className="relative inline-flex h-10 shrink-0 items-center rounded-full border border-border pl-3 pr-8 text-foreground hover:bg-muted/60">
      <span className={cn('text-muted-foreground', pinned && 'max-sm:sr-only')}><Trans>Sort:</Trans></span>
      <select
        aria-label={t`Sort by`}
        value={sortBy}
        onChange={(e) => changeSort(e.target.value as SortBy)}
        className="h-full cursor-pointer appearance-none bg-transparent pl-1 text-base font-medium focus:outline-none md:text-sm"
      >
        <option value="suggested">{t`Recommended`}</option>
        <option value="mine">{t`Rated by me`}</option>
        <option value="average">{t`Highest rated`}</option>
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3 h-4 w-4 text-muted-foreground" />
    </label>
  );
  // P1389 (founder): the photo choice sits at the top with the list's other settings.
  const photoChoice = user && (
    <label className="inline-flex min-h-10 items-center gap-2 text-sm text-muted-foreground">
      <input type="checkbox" checked={!showPhoto} onChange={(e) => togglePhoto(!e.target.checked)} className="h-4 w-4 accent-blue-600" />
      <Trans>Hide my photo on my votes</Trans>
    </label>
  );

  return (
    <>
      {!pinned && title}
      {state.kind === 'ready' && !authLoading && (
        <div
          className={pinned ? 'sticky z-30 -mx-4 space-y-2 border-b border-border bg-background px-4 pb-1 pt-3' : undefined}
          style={pinned ? { top: stickyTop } : undefined}
          data-testid="topics-sticky"
        >
          {pinned && title}
          {/* List settings, right above the table: sort left, anonymous right. Pinned (P1389): one
              row of controls and the photo choice as a small line, so the rows keep the screen. */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-sm text-muted-foreground">
            {sortControl}
            {pinned ? (
              <AddYourOwn onAdded={onAdded} />
            ) : (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {photoChoice}
                <AddYourOwn onAdded={onAdded} />
              </div>
            )}
          </div>
          {pinned && photoChoice}
        </div>
      )}

      {state.kind === 'loading' && <TopicListWait onRetry={load} />}

      {state.kind === 'error' && (
        <div className="rounded-lg border border-border p-4">
          <p className="text-base text-foreground"><Trans>We could not load the topics.</Trans></p>
          <Button
            type="button"
            variant="outline"
            className="mt-3 min-h-11"
            onClick={() => {
              setState({ kind: 'loading' });
              load();
            }}
          >
            <Trans>Try again</Trans>
          </Button>
        </div>
      )}

      {state.kind === 'ready' && topics.length === 0 && (
        <p className="mt-4 text-base text-muted-foreground"><Trans>No topics yet. Add the first one.</Trans></p>
      )}

      {state.kind === 'ready' && topics.length > 0 && (
        <>
          <ul className="mt-3 flex flex-col divide-y divide-border border-t border-border" data-testid="topic-list">
            {listed.map((t) => (
              <TopicRow
                key={t.id}
                topic={t}
                shownRating={t.id in pending ? (pending[t.id] ?? null) : t.myRating}
                canVote={!!user}
                guest={!user}
                onRate={handleRate}
              />
            ))}
          </ul>
          {renderFooter?.(footer)}
        </>
      )}
    </>
  );
}
