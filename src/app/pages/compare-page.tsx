/**
 * @file compare-page.tsx
 * @description P1337: the compare view. Route: /compare/:slug?tag=<tag>
 *
 * The statements the viewer and one other person both hold a position on, largest gap first,
 * agreements last but present. A plain list on purpose: two people share one phone, so no
 * swiping, no modes, nothing hidden. Rows open the point in a NEW tab so the comparison stays
 * on screen. Stance columns reuse the letters vocabulary (letter-reveal-ordinal.tsx): blue on
 * both sides, never green/red.
 *
 * Access: signed-in viewers only. Reached from "Compare with me" on a profile's Points tab.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ChevronRight, Pin } from 'lucide-react';
import { useAuth } from '@/auth';
import { getProfileBySlug } from '@/app/data/api';
import { getAnsweredTags, getSharedTags } from '@/app/data/compare-service';
import {
  ROUNDS_POLL_MS,
  currentRound,
  getEventRoundsState,
  getRoundEvent,
} from '@/app/data/event-rounds-service';
import { getMyRoomStatus } from '@/app/data/event-room-service';
import { LIVE_ROLE_LINE, liveRole, roundClock, roundTiming } from '@/lib/round-clock';
import { setLabel } from '@/lib/set-labels';
import { SEO } from '@/app/components/seo';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { StanceColumn, StatementRow, type Person } from '@/app/components/compare/statement-row';

// The row moved to a shared component (also the event room's table card); kept importable here.
export { StatementRow };
import {
  POSITION_FULL_LABELS,
  type PositionKey,
} from '@/lib/compare-positions';
import { cn } from '@/lib/utils';
import type { Profile } from '@/app/types';
import { CompareRowsSkeleton } from '@/app/pages/compare-rows-skeleton';
import { SectionWait } from '@/components/ui/section-wait';
import { useCompareRows } from '@/app/pages/use-compare-rows';
import { comparePath, profilePath } from '@/lib/profile-path';

function toPerson(profile: Profile, name = profile.name): Person {
  return {
    name,
    photoUrl: profile.avatarUrl ?? undefined,
    avatarColor: profile.avatarColor,
    hasPledged: profile.hasPledged ?? false,
  };
}

/** A statement only the other person answered: the statement and their position, no "You" column. */
function TheirRow({ pointId, statement, them, position }: { pointId: string; statement: string; them: Person; position: PositionKey }) {
  useLanguage();
  return (
    <li className="bg-white rounded-xl border border-border">
      <a
        href={`/point/${pointId}`}
        target="_blank"
        rel="noopener noreferrer"
        className="block rounded-xl p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <div className="rounded-lg border border-border bg-gray-50 p-4">
          <div className="flex items-start gap-3">
            <div className="w-6 h-6 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0 text-blue-600 mt-0.5">
              <Pin size={12} className="rotate-45" />
            </div>
            <p className="text-lg font-medium text-[#1A1A1A] flex-1 min-w-0 break-words leading-snug">{statement}</p>
            <ChevronRight size={18} className="shrink-0 mt-1 text-[#1A1A1A]/30" aria-hidden />
          </div>
        </div>
        <div className="mt-4 flex">
          <StanceColumn person={them} label={POSITION_FULL_LABELS[position]} />
        </div>
      </a>
    </li>
  );
}

/**
 * Where the viewer sits in the round on NOW (P1337, founder walkthrough 6). Compare opened from a
 * table carries that round and table in its URL; if the host has since moved the viewer, or a new
 * round has started, `moved` is true — the page says where they are now.
 */
function useSeatNow(roundId: string | null, table: number | null) {
  const [now, setNow] = useState<{ moved: boolean; table?: number; line?: string; slug?: string }>({ moved: false });
  useEffect(() => {
    if (!roundId || table == null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    void (async () => {
      const event = await getRoundEvent(roundId).catch(() => null);
      if (!event || cancelled) return;
      const read = async () => {
        try {
          const [state, self] = await Promise.all([getEventRoundsState(event.eventId), getMyRoomStatus(event.eventId)]);
          if (cancelled) return;
          const round = currentRound(state);
          const seats = round ? state.seatsByRound.get(round.id) ?? [] : [];
          const seat = round && self ? seats.find(s => s.id === self.id) : undefined;
          if (round && seat && round.id === roundId && seat.table === table) return setNow({ moved: false, slug: event.slug });
          if (!round || !seat) return setNow({ moved: true, slug: event.slug });
          const hasObserver = seats.some(s => s.role === 'observer');
          const phase = roundClock(round.startedAt, Date.now(), hasObserver, roundTiming(round)).phase;
          setNow({ moved: true, table: seat.table, line: LIVE_ROLE_LINE[liveRole(seat.role, phase)], slug: event.slug });
        } catch {
          /* keep what is shown */
        }
      };
      await read();
      if (!cancelled) timer = setInterval(() => void read(), ROUNDS_POLL_MS);
    })();
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [roundId, table]);
  return now;
}

interface BaseResult {
  key: string;
  person: Profile | null;
  tags: { tag: string; count: number }[];
  error: boolean;
}

/** P1932: Back from the page's early states (signed out, an error): a way back the caller gave (P1337), else the person's profile. */
function profileBack(backTo: string | undefined, slug: string | undefined): string {
  return backTo || profilePath(slug ?? '');
}

/** P1932: Back when no such person exists: a way back the caller gave, else home. */
function homeBack(backTo: string | undefined): string {
  return backTo || '/';
}

/** P1932: where Back goes on a cold arrival: the event room it came from (P1337), else this person's profile. */
function compareBackFallback(backTo: string | undefined, person: Profile): string {
  return backTo || profilePath(person.slug || person.id);
}

export function ComparePage() {
  useLanguage();
  const { slug } = useParams<{ slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, isLoading: authLoading } = useAuth();
  // P1337: a caller may pass a way back in navigation state (the event room did until walkthrough 7;
  // no caller passes it today). Without it, Back's cold fallback is the person's profile (P1932).
  const backTo = (useLocation().state as { backTo?: string } | null)?.backTo;
  const viewerId = user?.id;
  const tagParam = searchParams.get('tag');
  const tableParam = Number(searchParams.get('table'));
  const roundParam = searchParams.get('round');
  const tableNo = Number.isInteger(tableParam) && tableParam > 0 ? tableParam : null;
  const seatNow = useSeatNow(roundParam, tableNo);
  // Names for statement sets passed by the page that opened compare (the event's own set).
  const stateLabels = (useLocation().state as { setLabels?: Record<string, string> } | null)?.setLabels;

  // Results carry the key they were fetched for, so a stale result reads as "loading"
  // instead of flashing the previous person's or tag's rows.
  const baseKey = viewerId && slug ? `${viewerId}:${slug}` : null;
  const [base, setBase] = useState<BaseResult | null>(null);

  useEffect(() => {
    if (!baseKey || !viewerId || !slug) return;
    let cancelled = false;
    (async () => {
      try {
        const person = await getProfileBySlug(slug);
        let tags = person && person.id !== viewerId ? await getSharedTags(viewerId, person.id) : [];
        // Nothing shared yet: offer the sets the other person answered, so the page can still show
        // where they stand and invite "Add yours" instead of a dead end.
        if (person && person.id !== viewerId && tags.length === 0) tags = await getAnsweredTags(person.id);
        if (!cancelled) setBase({ key: baseKey, person, tags, error: false });
      } catch {
        if (!cancelled) setBase({ key: baseKey, person: null, tags: [], error: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [baseKey, viewerId, slug]);

  const baseReady = base && base.key === baseKey ? base : null;
  const person = baseReady?.person ?? null;
  const activeTag = tagParam ?? baseReady?.tags[0]?.tag ?? null;

  const { rowsReady, retry: retryRows } = useCompareRows(viewerId, person, activeTag);

  // The active tag stays in the chip list even when nothing is shared on it (it came from ?tag=).
  const chips = useMemo(() => {
    const tags = baseReady?.tags ?? [];
    if (!activeTag || tags.some(t => t.tag === activeTag)) return tags;
    return [...tags, { tag: activeTag, count: 0 }];
  }, [baseReady, activeTag]);

  const language = useLanguage();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- language: the words made inside follow it
  const me = useMemo(() => (user ? toPerson(user, t`You`) : null), [user, language]);
  const them = useMemo(() => (person ? toPerson(person) : null), [person]);

  // P1586: nothing of the page is drawn yet, so the one page loader (the grey Shell comes with the content).
  if (authLoading) return <ClarityPageLoader />;

  if (!user) {
    const here = `${comparePath(slug ?? '')}${tagParam ? `?tag=${encodeURIComponent(tagParam)}` : ''}`;
    return (
      <Shell back={profileBack(backTo, slug)}>
        <Link to={`/login?redirect=${encodeURIComponent(here)}`} className="text-sm font-medium text-blue-700 underline">
          <Trans>Sign in to compare</Trans>
        </Link>
      </Shell>
    );
  }

  if (person && person.id === viewerId) return <Navigate to={profilePath(person.slug ?? person.id)} replace />;

  if (!baseReady) return <ClarityPageLoader />;
  if (baseReady.error) return <Shell back={profileBack(backTo, slug)}><Muted><Trans>Could not load the comparison.</Trans></Muted></Shell>;
  if (!person || !me || !them) return <Shell back={homeBack(backTo)}><Muted><Trans>We could not find that person.</Trans></Muted></Shell>;

  const firstName = String(person.name.split(' ')[0]); // split always returns a first part

  // A button, not a small link: it is this page's only way forward when you haven't answered (visual QA).
  // P1337: offered on a profile visit; opened from a round, the table talks, it does not fill in.
  const addYours = activeTag && !backTo && (
    <Link
      to={`/stake/${encodeURIComponent(activeTag)}`}
      className="inline-flex min-h-10 shrink-0 items-center rounded-lg bg-blue-500 px-4 text-sm font-medium text-white hover:bg-blue-700"
      data-testid="compare-add-yours"
    >
      <Trans>Add yours</Trans>
    </Link>
  );

  let body: ReactNode;
  if (!activeTag) {
    body = <Muted><Trans>{firstName} hasn&rsquo;t answered any statements yet.</Trans></Muted>;
  } else if (!rowsReady) {
    body = <SectionWait key={activeTag} onRetry={retryRows}><CompareRowsSkeleton /></SectionWait>;
  } else if (rowsReady.error) {
    body = <Muted><Trans>Could not load the comparison.</Trans></Muted>;
  } else {
    const { rows, theirsOnly, mineOnlyCount } = rowsReady;
    body = (
      <div className="space-y-6">
        {rows.length > 0 && (
          <ul className="space-y-3">
            {rows.map(row => (
              <StatementRow
                key={row.pointId}
                row={row}
                me={me}
                them={them}
              />
            ))}
          </ul>
        )}
        {theirsOnly.length > 0 && (
          <section data-testid="compare-theirs-only">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-[#1A1A1A]"><Trans>Only {firstName} answered</Trans></h2>
              {addYours}
            </div>
            <ul className="space-y-3">
              {theirsOnly.map(r => (
                <TheirRow key={r.pointId} pointId={r.pointId} statement={r.statement} them={them} position={r.position} />
              ))}
            </ul>
          </section>
        )}
        {rows.length === 0 && theirsOnly.length === 0 && (
          mineOnlyCount > 0
            ? <Muted><Trans>{firstName} hasn&rsquo;t answered {setLabel(activeTag, stateLabels)} yet.</Trans></Muted>
            : (
              <div className="flex items-center justify-between gap-3">
                <Muted><Trans>Nothing on {setLabel(activeTag, stateLabels)} answered yet.</Trans></Muted>
                {addYours}
              </div>
            )
        )}
      </div>
    );
  }

  return (
    <Shell>
      <SEO title={t`You and ${firstName}`} noIndex />
      {/* P1932: Back from anywhere; a cold arrival (a shared link) goes to this person's profile. */}
      <FocusHeader fallback={compareBackFallback(backTo, person)} />
      <header className="mb-4">
        <p className="text-xs uppercase tracking-wide text-[#1A1A1A]/50"><Trans>Where you each stand</Trans></p>
        <h1 className="mt-1 text-xl font-semibold text-[#1A1A1A] leading-tight break-words">
          <Trans>You and {firstName}</Trans>
        </h1>
      </header>

      {seatNow.moved && seatNow.table != null && (
        <div
          className="mb-4 flex min-h-11 items-center justify-between gap-3 rounded-lg bg-blue-50 px-4 text-sm text-blue-900"
          role="status"
          data-testid="compare-moved"
        >
          <span>
            <Trans>Now table {seatNow.table} · {seatNow.line}</Trans>
          </span>
          {seatNow.slug && (
            <Link to={`/events/${seatNow.slug}/meet`} className="inline-flex min-h-10 items-center font-medium text-blue-700">
              <Trans>Go</Trans>
            </Link>
          )}
        </div>
      )}

      {chips.length > 0 && (
        <div className="mb-4 flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label={t`Statement set`}>
          {chips.map(({ tag }) => (
            <button
              key={tag}
              type="button"
              aria-pressed={tag === activeTag}
              onClick={() =>
                setSearchParams(
                  prev => {
                    const params = new URLSearchParams(prev);
                    params.set('tag', tag);
                    return params;
                  },
                  { replace: true },
                )
              }
              className={cn(
                'shrink-0 rounded-full px-3 min-h-[40px] text-sm border',
                tag === activeTag
                  ? 'bg-blue-100 border-blue-200 text-blue-700 font-medium'
                  : 'bg-white border-border text-[#1A1A1A]/60',
              )}
            >
              {setLabel(tag, stateLabels)}
            </button>
          ))}
        </div>
      )}

      {body}
    </Shell>
  );
}

// No min-h-screen: under the layout's fixed header a full-viewport box overflows by the header's
// height, so a one-line empty page scrolled by 80px with nothing below (founder report).
/** `back`: the page's states before the comparison draw (signed out, an error, no such person) keep a Back too (P1932). */
function Shell({ children, back }: { children: ReactNode; back?: string }) {
  return (
    <div>
      {/* The page's grey, as a fixed layer behind it: it fills the screen without adding height. */}
      <div className="pointer-events-none fixed inset-0 -z-10 bg-gray-50" aria-hidden="true" />
      <div className="mx-auto w-full max-w-lg px-4 py-5">{back && <FocusHeader fallback={back} />}{children}</div>
    </div>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <p className="text-sm text-[#1A1A1A]/60">{children}</p>;
}

export default ComparePage;
