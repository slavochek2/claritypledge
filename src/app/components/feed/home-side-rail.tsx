/**
 * P1392 → P1401 → P1415: the home page's pointers — OUR next events and the group, by name.
 * Two placements (founder, 2026-10-04: "very often I want to go immediately to see events or to
 * show a group"; phones showed neither):
 *   - desktop (lg+): the right column, Next events first, then Groups, level with the first card.
 *     Groups lists only the `cm` group, "Clarity Practice Community · Chiang Mai" (P1415; renamed from "Communication Activism Community" in P1543);
 *   - phones/tablets: a compact block at the top of the page, above search — Next events only
 *     (P1415: no Groups section; groups stay one tap away in the You sheet, P1543: the bottom bar's Groups tab became Events).
 * Exactly one placement is mounted for the current width, so each visit fetches once.
 * Nothing here is a filled button — the page's one primary action stays the header CTA (P955).
 * Any failure degrades to a short line; the feed never waits on, or breaks because of, this.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { Skeleton } from "@/components/ui/skeleton";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDaysIcon, LandmarkIcon } from "lucide-react";
import { homeRead, HOME_GROUP_SLUG, type HomeHighlights } from "@/app/data/offline-reads";
import { readThrough } from "@/lib/offline-read-cache";
import { useReconnectKey } from "@/app/hooks/use-reconnect-key";
import type { EventWithHost } from "@/app/types";
import type { Organization } from "@/app/data/organizations-service.interface";
import { EventCard } from "@/app/prototypes/events/components/EventCard";
import { OrgInitials } from "@/app/components/organizations/org-initials";
import { useAuth } from "@/auth";
import { EVENTS_LIST_TO, EVENTS_NAV_TO } from "@/app/components/layout/nav-links";

const MAX_EVENTS = 2;
const DESKTOP_QUERY = "(min-width: 1024px)"; // Tailwind lg

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== "undefined" && window.matchMedia?.(DESKTOP_QUERY).matches === true,
  );
  useEffect(() => {
    const mq = window.matchMedia?.(DESKTOP_QUERY);
    if (!mq) return;
    const onChange = () => setIsDesktop(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isDesktop;
}

type Loaded<T> = T[] | null | "error"; // null = loading

function useHomeHighlights() {
  const [data, setData] = useState<HomeHighlights | null | "error">(null);
  const [fromCache, setFromCache] = useState(false);
  // P1408 (review): re-read on reconnect while what is shown is a saved copy or an error, as the
  // feed does — otherwise the rail stays stale until the page remounts.
  const reconnectKey = useReconnectKey(fromCache || data === "error");
  useEffect(() => {
    let cancelled = false;
    // P1407: through the offline cache, like the feed — offline shows the last-seen copy.
    const r = homeRead();
    readThrough(r.type, r.id, r.fetch, {
      // P1337: a saved copy shown only because the network was slow is replaced by the read's own
      // late answer when it comes.
      onLate: (late) => {
        if (cancelled || !late) return;
        setData(late);
        setFromCache(false);
      },
    })
      .then((read) => {
        if (cancelled) return;
        if (read.source === "offline" || !read.data) setData("error");
        else {
          setData(read.data);
          setFromCache(read.source === "cache");
        }
      })
      .catch(() => {
        if (!cancelled) setData("error");
      });
    return () => {
      cancelled = true;
    };
  }, [reconnectKey]);
  if (data === null || data === "error") return { events: data, groups: data } as { events: Loaded<EventWithHost>; groups: Loaded<Organization> };
  // Only events that have not started yet — applied HERE, not at fetch, so a saved copy (and the
  // service's 12-hour grace window) never shows last night's Clarity Night as "next".
  const now = Date.now();
  const seen = new Set<string>();
  const events = data.events
    .filter((e) => e.status === "upcoming" && new Date(e.datetime).getTime() > now)
    .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
    .sort((a, b) => new Date(a.datetime).getTime() - new Date(b.datetime).getTime())
    .slice(0, MAX_EVENTS);
  // P1415: the rail names ONE group (HOME_GROUP_SLUG); every other sits behind "All groups".
  // `?? []`: a copy saved before `groups` existed must not crash the page.
  return { events, groups: (data.groups ?? []).filter((g) => g.slug === HOME_GROUP_SLUG) };
}

/** The SAME card the events pages use (banner picture, date, title, host, place, going) —
 *  P1401 design pass: the home page must not invent its own look for an event.
 *  Above the fold at every width, so the banner loads eagerly (P1417).
 *  `row` (phones): a sideways row that snaps card by card, the next card peeking so it is
 *  obvious there is more (the myCNX "swipeable rows" pattern; no swiping inside a card). */
function EventsList({ events, row = false }: { events: Loaded<EventWithHost>; row?: boolean }) {
  const { user } = useAuth();
  if (events === null) return <Skeleton className="h-[400px] w-full max-w-sm rounded-xl" />;
  if (events === "error") return <p className="text-sm text-muted-foreground"><Trans>Couldn't load events.</Trans></p>;
  if (events.length === 0) return <p className="text-sm text-muted-foreground"><Trans>No events scheduled yet.</Trans></p>;
  const cards = events.map((e) => (
    <div key={e.id} className={row && events.length > 1 ? "flex w-[85%] max-w-sm shrink-0 snap-start [&>a]:w-full" : row ? "max-w-sm" : ""}>
      <EventCard event={e} isLoggedIn={!!user} userId={user?.id} bannerLoading="eager" />
    </div>
  ));
  if (row && events.length > 1) {
    // scroll-px keeps the 16px gutter after a swipe; the bleed is phone-only so tablets don't clip.
    return (
      <div className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:scroll-px-0 sm:px-0">
        {cards}
      </div>
    );
  }
  return <div className="space-y-3">{cards}</div>;
}

/** Each group as a small version of the groups-page card: the same initials tile, name,
 *  border and hover — not a pill style of its own. */
function GroupLinks({ groups }: { groups: Loaded<Organization> }) {
  // P1406: a placeholder the size of the real card, so nothing shifts when it arrives.
  if (groups === null)
    return (
      <div className="space-y-2" aria-hidden data-testid="groups-placeholder">
        <Skeleton className="h-[58px] rounded-lg border border-border" />
      </div>
    );
  if (groups === "error" || groups.length === 0) return null;
  return (
    <div className="space-y-2">
      {groups.map((g) => (
        <Link
          key={g.id}
          to={`${EVENTS_NAV_TO}/${g.slug}`}
          className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 transition-all duration-200 hover:border-blue-500/50 hover:shadow-lg"
        >
          <OrgInitials name={g.name} />
          <span className="min-w-0 text-sm font-semibold text-foreground">{g.name}</span>
        </Link>
      ))}
    </div>
  );
}

function SectionTitle({ icon: Icon, children }: { icon: typeof LandmarkIcon; children: React.ReactNode }) {
  return (
    // P1406 (founder): headings read smaller than the Stories/Points tabs — base size now.
    <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
      <Icon className="w-4 h-4" aria-hidden /> {children}
    </h2>
  );
}

function MoreLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Link to={to} className="inline-block text-sm text-blue-600 hover:underline">
      {children}
    </Link>
  );
}

/** "Next event" for one, "Next events" otherwise (founder: desktop showed one under a plural). */
function nextEventsLabel(events: Loaded<EventWithHost>): string {
  return Array.isArray(events) && events.length === 1 ? t`Next event` : t`Next events`;
}

/** Desktop: the right column beside the feed. */
export function HomeSideRail() {
  const isDesktop = useIsDesktop();
  return isDesktop ? <RailContent /> : null;
}

function RailContent() {
  useLanguage();
  const { events, groups } = useHomeHighlights();
  return (
    <aside className="w-72 shrink-0 space-y-4" aria-label={t`Events and groups`} data-testid="home-side-rail">
      <section className="space-y-3">
        <SectionTitle icon={CalendarDaysIcon}>{nextEventsLabel(events)}</SectionTitle>
        <EventsList events={events} />
        <MoreLink to={EVENTS_LIST_TO}><Trans>All events</Trans></MoreLink>
      </section>
      {/* P1415 review: no group to name (missing, renamed, private, or the read failed) → no
          section at all, rather than a lonely heading over "All groups". Loading keeps it. */}
      {(groups === null || (Array.isArray(groups) && groups.length > 0)) && (
        <section className="space-y-3">
          <SectionTitle icon={LandmarkIcon}><Trans>Groups</Trans></SectionTitle>
          <GroupLinks groups={groups} />
          <MoreLink to={EVENTS_NAV_TO}><Trans>All groups</Trans></MoreLink>
        </section>
      )}
    </aside>
  );
}

/** Phones and tablets: the next events, compact, at the top of the page (no groups — P1415). */
export function HomeTopBlock() {
  const isDesktop = useIsDesktop();
  return isDesktop ? null : <TopContent />;
}

function TopContent() {
  useLanguage();
  const { events } = useHomeHighlights();
  // Nothing to point at: no block at all, rather than an empty band above search.
  if ((Array.isArray(events) && events.length === 0) || events === "error") return null;
  return (
    <section aria-label={t`Next events`} data-testid="home-top-block" className="mb-6 space-y-2">
      <div className="flex items-center justify-between">
        <SectionTitle icon={CalendarDaysIcon}>{nextEventsLabel(events)}</SectionTitle>
        <MoreLink to={EVENTS_LIST_TO}><Trans>All events</Trans></MoreLink>
      </div>
      <EventsList events={events} row />
    </section>
  );
}
