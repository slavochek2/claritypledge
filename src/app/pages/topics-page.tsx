/**
 * @file topics-page.tsx
 * @description P1347: /topics — vote for the next Clarity Night topic.
 *
 * Founder redesign: a plain list with stars ("everybody understands stars"), no videos,
 * and ONE "Add your own" at the top — no second ideas button per topic. A topic an
 * attendee adds joins the list at once and always sits above the host's topics.
 *
 * Voting needs sign-in: only people's votes count. Each voter chooses to show their photo
 * on their votes or vote anonymously. A topic's average and voters show ONLY on topics you
 * voted on (enforced in Postgres), so the crowd never anchors a first vote. Adding a topic
 * needs sign-in; only its title is public, a comment or link goes to the host.
 *
 * Votes are advisory. Nothing on this page picks the topic.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { countTopics } from '@/app/components/shared/count-labels';
import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { ChevronDown, Plus } from 'lucide-react';
import { SEO } from '@/app/components/seo';
import { useAuth } from '@/auth';
import { TopicListWait } from '@/app/components/topics/topic-list-wait';
import { TopicRowView, type TopicRowProps } from '@/app/components/topics/topic-row';
import { useTopicVotes, type SortBy } from '@/app/components/topics/use-topic-votes';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { useAddTopic } from '@/app/components/topics/use-add-topic';
import { cn, profilePath } from '@/lib/utils';

const signInHref = (back: string) => `/login?redirect=${encodeURIComponent(back)}`;
const signUpHref = (back: string) => `/signup?redirect=${encodeURIComponent(back)}`;
/**
 * Stars a signed-out visitor tapped, kept until they sign in, then saved.
 * P1414: localStorage, not sessionStorage — the email sign-in link can open in a new tab, which
 * has its own sessionStorage, and the stars were lost. Kept an hour — long enough to open the
 * sign-in email — so a shared device does not hand one visitor's stars to whoever signs in later.
 */
const GUEST_STORE = 'p1347-guest-ratings';
const GUEST_TTL_MS = 60 * 60 * 1000;
function readGuest(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(GUEST_STORE) ?? '{}') as { at?: number; r?: Record<string, number> };
    if (!raw.at || !raw.r || Date.now() - raw.at > GUEST_TTL_MS) return {};
    return raw.r;
  } catch {
    return {};
  }
}
function writeGuest(v: Record<string, number>) {
  try {
    if (Object.keys(v).length) localStorage.setItem(GUEST_STORE, JSON.stringify({ at: Date.now(), r: v }));
    else localStorage.removeItem(GUEST_STORE);
  } catch {
    /* storage blocked: the stars still show for this visit */
  }
}

type TopicsPageProps = {
  /**
   * P1414: rendered inside another page (the next Clarity Night's event page) — no SEO, no
   * page heading, no pinned bar, and nothing at all until there are topics to rate.
   */
  embedded?: boolean;
  /** Where sign-in and sign-up return to — the event page when embedded, so the visitor lands back where they rated. */
  returnTo?: string;
  /** Embedded only: the host page's spacing, applied to the section so an absent section leaves no divider. */
  className?: string;
  /** Embedded only: anchor id for links into the section. */
  id?: string;
  /** Embedded only: whether the section is on screen (it is absent while loading, on error, with no topics). */
  onVisibleChange?: (visible: boolean) => void;
};

export function TopicsPage({ embedded = false, returnTo = '/topics', className, id, onVisibleChange }: TopicsPageProps = {}) {
  useLanguage();
  const { user, isLoading: authLoading } = useAuth();
  // Founder (P1389, 2026-10-05): every topic on the page, no "Show more" — a vote is a comparison,
  // and rows behind a button were never seen, so the first page won by position, not preference.
  const { state, setState, load, pending, showPhoto, handleRate, togglePhoto, topics, listed, sortBy, changeSort } =
    useTopicVotes({ user, authLoading, readGuest, writeGuest, keepExistingRatings: true });

  // P1414: embedded, the section is absent rather than a spinner, an error box or an empty frame —
  // and the host page is told, so nothing on it points at a section that is not there.
  const embedVisible = state.kind === 'ready' && !authLoading && topics.length > 0;
  useEffect(() => {
    if (embedded) onVisibleChange?.(embedVisible);
  }, [embedded, embedVisible, onVisibleChange]);
  if (embedded && !embedVisible) return null;

  return (
    <div className={embedded ? cn('w-full', className) : 'mx-auto w-full max-w-4xl px-4 pb-0 pt-6 sm:pt-10'} id={embedded ? id : undefined} data-testid={embedded ? 'topic-vote-embed' : undefined}>
      {!embedded && <SEO
        title={t`Vote for the next topic`}
        description={t`Vote for the next Clarity Night topic, or add your own.`}
        url="/topics"
      />}

      {/* P1512: the same Back as every other focus page, in the shell's top bar. */}
      {!embedded && <FocusHeader fallback="/" />}

      {embedded ? (
        <header className="mb-3">
          <h2 className="text-lg font-semibold leading-tight text-foreground sm:text-xl"><Trans>Vote for this night's topic</Trans></h2>
          <p className="mt-1 text-base text-muted-foreground">
            <Trans>Rate the topics you'd enjoy talking about. You'll see how others rated after you rate.</Trans>
          </p>
        </header>
      ) : (
      <header className="mb-5">
        <div>
        <h1 className="text-2xl font-semibold leading-tight text-foreground sm:text-3xl">
          <Trans>Help pick the next Clarity Night topic</Trans>
        </h1>
        <p className="mt-2 text-base text-muted-foreground">
          <Trans>Rate the topics you like. You'll see results after you rate.</Trans>
        </p>
        </div>
      </header>
      )}

      {state.kind === 'ready' && !authLoading && (
        <>
          {/* List settings, right above the table: sort left, anonymous right. */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <label className="relative inline-flex h-10 items-center rounded-full border border-border pl-3 pr-8 text-foreground hover:bg-muted/60">
              <span className="text-muted-foreground"><Trans>Sort:</Trans></span>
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
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {/* P1389 (founder): the photo choice sits at the top with the list's other settings. */}
            {user && (
              <label className="inline-flex min-h-10 items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={!showPhoto}
                  onChange={(e) => togglePhoto(!e.target.checked)}
                  className="h-4 w-4 accent-blue-600"
                />
                <Trans>Hide my photo on my votes</Trans>
              </label>
            )}
            <AddYourOwn onAdded={load} returnTo={returnTo} quiet={embedded} />
            </div>
          </div>
        </>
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
        <p className="mt-4 text-base text-muted-foreground"><Trans>No topics yet. Suggest the first one.</Trans></p>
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
                returnTo={returnTo}
                linksInNewTab={embedded}
                stacked={embedded}
              />
            ))}
          </ul>
          {!embedded && (<>
          {/* Pinned bar (no bottom menu on this page): the count. Back is the shell top bar's (FocusHeader below). */}
          <div className="h-40" aria-hidden />
          <div className="fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 border-t border-border bg-background px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-sheet">
            <p className="text-sm text-muted-foreground" data-testid="topic-count">
              {countTopics(topics.length)}
            </p>
          </div>
          </>)}
        </>
      )}
    </div>
  );
}

// ─── Row ─────────────────────────────────────────────────────────────────────


function TopicRow({ returnTo, linksInNewTab, ...row }: TopicRowProps & {
  returnTo: string;
  linksInNewTab: boolean;
  stacked: boolean;
}) {
  useLanguage();
  const { topic } = row;
  return (
    <TopicRowView
      {...row}
      guestSave={(
        <Trans><Link to={signUpHref(returnTo)} className="text-blue-600 hover:text-blue-700">
          Sign up
        </Link>{' '}or{' '}<Link to={signInHref(returnTo)} className="text-blue-600 hover:text-blue-700">
          log in
        </Link>{' '}to save your rating</Trans>
      )}
      authorLine={(
        <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="topic-author">
          {topic.author ? (
            <AddedBy
              avatar={(
                <span className="flex">
                  <GravatarAvatar name={topic.author.name} photoUrl={topic.author.avatarUrl ?? undefined} avatarColor={topic.author.avatarColor ?? undefined} isPledger={topic.author.hasPledged} size="sm" className="!h-5 !w-5 !text-[9px]" />
                </span>
              )}
              author={topic.author.slug ? (
                <Link to={profilePath(topic.author.slug)} {...(linksInNewTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})} className="font-medium text-foreground hover:underline">
                  {topic.author.name}
                </Link>
              ) : (
                <span className="font-medium text-foreground">{topic.author.name}</span>
              )}
            />
          ) : (
            <Trans>Added by an attendee</Trans>
          )}
        </p>
      )}
    />
  );
}

/** "Added by" with the person's picture and name in the sentence. */
function AddedBy({ avatar, author }: { avatar: ReactNode; author: ReactNode }) {
  useLanguage();
  return <Trans>Added by{avatar}{author}</Trans>;
}

// ─── Add your own (the one input on the page) ───────────────────────────────

function AddYourOwn({ onAdded, returnTo, quiet }: { onAdded: () => Promise<void>; returnTo: string; quiet: boolean }) {
  useLanguage();
  const { user, open, setOpen, title, setTitle, extra, setExtra, anonymous, setAnonymous, status, setStatus, close, submit } =
    useAddTopic(onAdded);

  return (
    <Dialog open={open} onOpenChange={close}>
      {/* Embedded, outline: the host page's Register stays the one filled action (P955). */}
      <Button
        type="button"
        variant={quiet ? 'outline' : 'default'}
        className={'min-h-11 self-start'}
        onClick={() => setOpen(true)}
      >
        <Plus className="mr-1 h-4 w-4" aria-hidden /> <Trans>Suggest a topic</Trans>
      </Button>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle><Trans>Suggest a topic</Trans></DialogTitle>
        </DialogHeader>
        {!user ? (
          <p className="text-base text-foreground">
            <Trans><Link to={signInHref(returnTo)} className="font-medium text-blue-700 underline underline-offset-2">
              Sign in
            </Link>{' '}
            to add a topic.</Trans>
          </p>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3" data-testid="add-topic-form">
            <label htmlFor="new-topic" className="sr-only">
              <Trans>Your topic</Trans>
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
              placeholder={t`Your topic`}
              className="min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base"
            />
            <textarea
              value={extra}
              onChange={(e) => {
                setExtra(e.target.value);
                if (status === 'long') setStatus('idle');
              }}
              maxLength={1000}
              rows={3}
              placeholder="Comment or YouTube link (optional)"
              aria-label="Comment or YouTube link (optional)"
              className="w-full rounded-lg border border-border bg-background p-3 text-base"
            />
            <label className="flex min-h-10 items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} className="h-4 w-4 accent-blue-600" />
              <Trans>Add anonymously</Trans>
            </label>
            {status === 'empty' && <p className="text-sm text-red-600"><Trans>Write a topic first.</Trans></p>}
            {status === 'long' && <p className="text-sm text-red-600"><Trans>Keep the comment under 240 characters.</Trans></p>}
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
