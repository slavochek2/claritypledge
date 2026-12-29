/**
 * @file org-page.tsx
 * @description P1010: Clarity Group page (/groups/:slug). A Meetup-style
 * container with About / Members / Events tabs and a persistent Join / Manage
 * membership CTA. Join routes to /groups/:slug/join, where accepting the Clarity
 * Group Terms creates the membership row (which IS the acceptance record).
 * About describes the group; the terms live on the join page, not here.
 * Events reuses the production events list (/events/list) — NOT the /cm calendar.
 *
 * One hardcoded org exists (cm); an unknown slug renders a not-found state, never a
 * create-org flow (Decision 7, Non-Goals). The route stays dynamic rather than static
 * on purpose — the slug is a lookup key, not a creation surface (Decision, spec line
 * 254) — so a second seeded org needs no routing change. `champions` was seeded here
 * originally and cut before it reached prod (founder decision, 2026-07-29).
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useNavigate, useLocation, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { XIcon } from "lucide-react";
import { useAuth } from "@/auth/AuthContext";
import { analytics } from "@/lib/mixpanel";
import { SEO } from "@/app/components/seo";
import { ClarityPageLoader } from "@/components/ui/clarity-loader";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { OrgHeader } from "@/app/components/organizations/org-header";
import { PledgerGrid } from "@/app/components/social/pledger-grid";
import { EventsList } from "@/app/prototypes/events/components/EventsList";
import { organizationsService } from "@/app/data/organizations-service";
import type { Organization, OrgMember, OrgParticipation, OrgRole } from "@/app/data/organizations-service.interface";
import { safeLinkHref } from "@/app/prototypes/events/location-utils";
import { URL_RUN, splitTrailingPunctuation } from "@/lib/linkify";
import { ChatContext } from "@/app/pages/chat/chat-state";
import { groupChatPath, HOME } from "@/app/pages/chat/chat-view-model";
import { PageFrame } from "@/app/components/layout/page-header";
import { FocusHeader } from "@/app/components/layout/focus-header";

type OrgTab = "about" | "members" | "events";

/** Underline tab styling — page-level navigation (see TabsList comment below). */
const ORG_TAB_CLASS =
  "min-h-11 rounded-none border-b-2 border-transparent bg-transparent px-1 pb-3 text-base " +
  "data-[state=active]:border-blue-600 data-[state=active]:bg-transparent " +
  "data-[state=active]:text-blue-600 data-[state=active]:shadow-none";

export function OrgPage() {
  useLanguage();
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [org, setOrg] = useState<Organization | null>(null);
  // P1060 review (HIGH): `undefined` means NOT YET KNOWN — either still loading or
  // the load failed. `[]` means the roster really is empty. Keeping these distinct is
  // the whole fix: the roster load swallows its error by design (see loadRoster), so
  // defaulting to `[]` published a confident "0 members" every time the fetch failed.
  // `participation` already models absence this way; the roster now matches it.
  const [members, setMembers] = useState<OrgMember[] | undefined>(undefined);
  const [myRole, setMyRole] = useState<OrgRole | null>(null);
  // P1060 D9: distinct RSVP'd profiles across this org's events. Undefined until
  // loaded and absent for a zero-participant org — both render as no row at all.
  const [participation, setParticipation] = useState<OrgParticipation | undefined>(undefined);
  // P1364: the tab lives in `?tab=` (replace), so Back from a member's profile or an event
  // returns to the same tab. The DEFAULT tab carries no param, and is still derived as before:
  // an invite link (?from=) is a pitch and opens About; otherwise Events when the group has any.
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const defaultTab: OrgTab = !org || searchParams.has("from") || !org.hasEvents ? "about" : "events";
  const activeTab: OrgTab =
    tabParam === "about" || tabParam === "members" || (tabParam === "events" && org?.hasEvents)
      ? (tabParam as OrgTab)
      : defaultTab;
  const setActiveTab = useCallback((next: OrgTab) => {
    setSearchParams(prev => {
      const params = new URLSearchParams(prev);
      if (next === defaultTab) params.delete("tab");
      else params.set("tab", next);
      return params;
    }, { replace: true });
  }, [setSearchParams, defaultTab]);
  // P1076: the post-join nudge — shown once, from either join path (own click via
  // org-join-page, or auto-join via AuthCallbackPage), both of which navigate here
  // with this history state. Read once into local state on mount, THEN clear the
  // history state itself — `window.history.state` (and so `location.state`) survives
  // a hard reload and browser back-navigation, so leaving it in place would resurrect
  // the banner on either after dismissal. Local state is what "once" actually means.
  const [showJustJoinedBanner, setShowJustJoinedBanner] = useState(
    () => Boolean((location.state as { justJoined?: boolean } | null)?.justJoined),
  );

  useEffect(() => {
    if ((location.state as { justJoined?: boolean } | null)?.justJoined) {
      navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    }
    // Intentionally mount-only: consumes the history state exactly once. Re-running
    // on navigate/location changes would clear state from an unrelated navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const orgId = org?.id ?? null;
  const orgSlug = org?.slug ?? null;
  const userId = user?.id ?? null;
  const isMember = myRole !== null;
  // P1060 D4: hosting into an organization is an ORGANIZER capability, not a
  // membership one — `membership_insert` lets any authenticated user join a public
  // org in one click, so "any member" would be close to "anyone" in practice.
  const canHost = myRole === "organizer";

  // Load the org + its (public) roster. Keyed on slug/reload ONLY — a user or
  // token-refresh change must never flash the spinner or reset the active tab
  // out from under the user mid-session (that's what the separate membership
  // effect below is for).
  useEffect(() => {
    let cancelled = false;

    async function loadRoster(orgSlugToLoad: string) {
      try {
        const roster = await organizationsService.getMembers(orgSlugToLoad);
        if (!cancelled) setMembers(roster);
      } catch (err) {
        // Still swallowed on purpose — see the call site. An empty Members tab is a
        // far better failure than a dead Events page. But it must stay UNKNOWN, not
        // become a zero: leaving `members` undefined is what keeps the count and the
        // "Be the first to join" copy from asserting something we never learned.
        console.error("Failed to load roster", err);
        if (!cancelled) setMembers(undefined);
      }
    }

    async function loadParticipation(id: string) {
      try {
        const byOrg = await organizationsService.getParticipation([id]);
        if (!cancelled) setParticipation(byOrg[id]);
      } catch (err) {
        console.error("Failed to load participants", err);
      }
    }

    async function loadOrg() {
      if (!slug) return;
      setLoading(true);
      setNotFound(false);
      setLoadError(false);
      // Must be cleared here, not left to loadRoster. Since the roster is no longer
      // awaited, `loading` clears while it is still in flight — and OrgPage does not
      // remount when navigating between two /groups/:slug pages (same route pattern), so
      // without this the previous org's member count and roster render under the new
      // org's name. If the roster fetch then fails, the wrong roster stays for good.
      setMembers(undefined);
      setParticipation(undefined);
      try {
        const loadedOrg = await organizationsService.getOrganizationBySlug(slug);
        if (cancelled) return;
        if (!loadedOrg) {
          // RLS/query returned null → a genuinely unknown (or private) slug.
          setNotFound(true);
          setOrg(null);
          return;
        }
        setOrg(loadedOrg);
        // The opening tab (About for an invite link, else Events when the group has any) is
        // now derived from the URL at render — see `defaultTab` (P1364).
        // The roster is deliberately NOT awaited here. /events now redirects to
        // a group page, so this page is the app's primary Events surface — and if the
        // roster fetch shared this try/catch, a get_organization_members failure
        // would render the full-page "Something went wrong" state and take the
        // events list down with it. The roster only feeds the Members tab; it must
        // degrade to an empty roster, not to a dead page. It also keeps the events
        // behind two sequential round-trips instead of one.
        void loadRoster(loadedOrg.slug);
        // Not awaited, for the same reason the roster is not: a failed count must
        // degrade to no row (which is also the honest zero rendering), never to a
        // dead Events page.
        void loadParticipation(loadedOrg.id);
      } catch (err) {
        // A thrown error is a transient failure (network/RPC), NOT a 404 —
        // surface a retryable error state, never a misleading "not found".
        if (!cancelled) {
          console.error("Failed to load organization", err);
          setLoadError(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadOrg();
    return () => { cancelled = true; };
  }, [slug, reloadKey]);

  // Load the caller's own membership. Keyed on user id + org id only — no
  // spinner, no tab reset; a token refresh at most re-runs this cheap query.
  useEffect(() => {
    let cancelled = false;
    async function loadMine() {
      if (!orgId) return;
      // P1383: clear the previous group's role first. The page is reused across
      // /groups/A → /groups/B, and myRole now drives the header's Host event link —
      // keeping A's "organizer" until B's lookup returns showed B a Host event the
      // caller may not hold (and the create form would silently file it under no group).
      setMyRole(null);
      if (!userId) return;
      try {
        const mine = await organizationsService.getMyMembership(orgId);
        if (!cancelled) setMyRole(mine?.role ?? null);
      } catch (err) {
        if (!cancelled) console.error("Failed to check membership", err);
      }
    }
    loadMine();
    return () => { cancelled = true; };
  }, [orgId, userId]);

  // Refetch just the roster (after a join/leave) without touching loading/tab state.
  const reloadRoster = useCallback(async () => {
    if (!orgSlug) return;
    try {
      setMembers(await organizationsService.getMembers(orgSlug));
    } catch (err) {
      // Same rule as the initial load: a failed refetch must not silently downgrade a
      // known roster to "0 members". Drop back to unknown and let the UI say so.
      console.error("Failed to reload roster", err);
      setMembers(undefined);
    }
  }, [orgSlug]);

  // Join is a terms-acceptance gate, not an in-place toggle — it always routes to
  // the dedicated terms page. Unauthenticated visitors may read the terms there;
  // login is only required at the accept action.
  // Forwards ?from= (P1076 session revision, 2026-08): invite links now point at
  // this page, not straight at /join, so the attribution param arrives here first
  // and must be carried onto /join or it's silently dropped.
  const handleJoin = useCallback(() => {
    const from = new URLSearchParams(location.search).get("from");
    const joinPath = `${location.pathname.replace(/\/$/, "")}/join`;
    navigate(from ? `${joinPath}?from=${encodeURIComponent(from)}` : joinPath);
  }, [navigate, location.pathname, location.search]);

  // P1512: the group's General chat, from the chat list the shell already holds (no extra request).
  // Not in the list yet (still loading): Home, where it will appear.
  // Right after joining, the channel is not in the in-memory list yet: read the list again before giving up.
  const chatContext = useContext(ChatContext);
  const chats = chatContext?.chats;
  const refreshChats = chatContext?.refresh;
  const [openingChat, setOpeningChat] = useState(false);
  // The refresh can resolve after the person has moved on (another page, or another group on this same
  // component). Redirect only if this page is still mounted AND still on the location the tap started from.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const locationKeyRef = useRef(location.key);
  locationKeyRef.current = location.key;
  const handleOpenChat = useCallback(async () => {
    if (!org || openingChat) return;
    const known = groupChatPath(chats ?? [], org.id);
    if (known !== HOME || !refreshChats) {
      navigate(known);
      return;
    }
    const startedAt = locationKeyRef.current;
    setOpeningChat(true);
    try {
      const refreshed = (await refreshChats()) ?? [];
      if (mountedRef.current && locationKeyRef.current === startedAt) {
        navigate(groupChatPath(refreshed, org.id));
      }
    } finally {
      if (mountedRef.current) setOpeningChat(false);
    }
  }, [navigate, org, chats, refreshChats, openingChat]);

  const handleLeave = useCallback(async () => {
    if (!org) return;
    try {
      const { left } = await organizationsService.leaveOrganization(org.id);
      // Only track a real leave — zero rows matched (double-click, already left) means
      // nothing actually changed.
      if (left) {
        analytics.track('org_left', { org_slug: org.slug });
      }
      setMyRole(null);
      await reloadRoster();
    } catch (err) {
      console.error("Failed to leave organization", err);
      toast.error(t`Couldn't complete leaving. Please try again.`);
      // Rethrow so the confirm dialog knows the leave failed and stays open —
      // OrgHeader awaits this. Swallowing it here closed the dialog on failure,
      // which reads as "left" while the membership row is still there.
      throw err;
    }
  }, [org, reloadRoster]);

  // P1193: the roster already carries every member's role, so the organizer count is
  // a filter over state the page has loaded — no second query, no new service method.
  //
  // `members === undefined` propagates as null (UNKNOWN), NOT as 0. The distinction is
  // the entire point: loadRoster swallows its error by design, so a failed fetch also
  // produces no rows, and `(members ?? []).filter(...).length` would report a confident
  // "0 organizers" about a group that may have three. OrgHeader refuses to offer Leave
  // on null rather than guessing which way to resolve it.
  const organizerCount = useMemo(
    () => (members === undefined ? null : members.filter((m) => m.role === "organizer").length),
    [members],
  );

  const language = useLanguage();
  const rosterItems = useMemo(
    () => (members ?? []).map((m) => ({
      id: m.profileId,
      slug: m.slug ?? "",
      name: m.name,
      reason: m.reason ?? undefined,
      signedAt: m.acceptedAt,
      avatarColor: m.avatarColor ?? undefined,
      avatarUrl: m.avatarUrl ?? undefined,
      badge: m.role === "organizer" ? t`Organizer` : undefined,
      isPledger: m.hasPledged,
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- language: the words made inside follow it
    [members, language],
  );

  // P1586: nothing of the page is drawn yet, so the one page loader.
  if (loading) return <ClarityPageLoader />;

  if (loadError) {
    return (
      <div className="min-h-screen px-4 py-20 text-center">
        <SEO title={t`Couldn't load group`} description={t`A temporary error occurred loading this page.`} />
        <h1 className="text-2xl font-bold"><Trans>Something went wrong</Trans></h1>
        <p className="mt-3 text-muted-foreground">
          <Trans>We couldn't load this page. Please try again.</Trans>
        </p>
        <Button className="mt-6 min-h-11" onClick={() => setReloadKey((k) => k + 1)}>
          <Trans>Retry</Trans>
        </Button>
      </div>
    );
  }

  if (notFound || !org) {
    return (
      <div className="min-h-screen px-4 py-20 text-center">
        <SEO title={t`Group not found`} description={t`This Clarity Group does not exist.`} noIndex={notFound} />
        <h1 className="text-2xl font-bold"><Trans>Group not found</Trans></h1>
        <p className="mt-3 text-muted-foreground">
          <Trans>Check the link and try again.</Trans>
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <SEO title={org.name} description={org.blurb ?? t`The ${org.name} community on ClarityPledge.`} url={`/groups/${org.slug}`} />
      {/* P1512: same content edge as every framed page (shell and public nav alike). */}
      <PageFrame className="space-y-8">
        {/* P1204 / P1512: Back to the parent. FocusHeader, not a fixed link to /groups: it returns to where
            the reader came from (chat -> group -> Back is chat) and only a cold arrival goes to /groups. Inside
            the shell it renders in the top bar, so it sits where every other page's Back sits. */}
        <FocusHeader fallback="/groups" parentName={t`Groups`} />

        {showJustJoinedBanner && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
            <span><Trans>Welcome! Know someone who might want to join too?</Trans></span>
            <button
              type="button"
              onClick={() => setShowJustJoinedBanner(false)}
              className="shrink-0 rounded p-1 text-blue-700 hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={t`Dismiss`}
            >
              <XIcon className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        <OrgHeader
          org={org}
          memberCount={members?.length ?? null}
          isMember={isMember}
          myRole={myRole}
          organizerCount={organizerCount}
          onJoin={handleJoin}
          onLeave={handleLeave}
          onOpenChat={chatContext ? handleOpenChat : undefined}
          onShowMembers={() => setActiveTab("members")}
          participation={participation}
          currentUserId={userId}
        />

        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as OrgTab)}>
          {/* Page-level nav uses the UNDERLINE idiom. The pill/segmented control
              is reserved for in-content filters (Upcoming/Past inside Events) —
              two levels of navigation must not share one visual language. */}
          <TabsList className="h-auto w-full justify-start gap-6 overflow-x-auto rounded-none border-b border-border bg-transparent p-0">
            {org.hasEvents && <TabsTrigger value="events" className={ORG_TAB_CLASS}><Trans>Events</Trans></TabsTrigger>}
            <TabsTrigger value="members" className={ORG_TAB_CLASS}><Trans>Members</Trans></TabsTrigger>
            <TabsTrigger value="about" className={ORG_TAB_CLASS}><Trans>About</Trans></TabsTrigger>
          </TabsList>

          <TabsContent value="about" className="pt-4">
            <AboutSection org={org} isMember={isMember} onJoin={handleJoin} />
          </TabsContent>

          {org.hasEvents && (
            <TabsContent value="events" className="pt-4">
              {/* The production events list, embedded — NOT the /cm Google Calendar
                  embed, which stays on /cm and is a different surface entirely. */}
              {/* P1060: the org's OWN events only. Before this the embedded list
                  called getUpcomingEvents()/getPastEvents() with no org argument,
                  so every organization showed every event on the platform — the
                  defect that made two organizations worse than one. */}
              <EventsList
                embedded
                orgId={org.id}
                orgSlug={org.slug}
                orgName={org.name}
                canHost={canHost}
                isMember={isMember}
              />
            </TabsContent>
          )}

          <TabsContent value="members" className="pt-4">
            {members === undefined ? (
              /* P1060 review (HIGH): unknown roster is NOT an empty roster. Saying
                 "Be the first to join" to someone looking at a failed fetch invents a
                 fact about the group. */
              <p className="py-8 text-center text-sm text-muted-foreground">
                <Trans>Couldn't load members. Reload to try again.</Trans>
              </p>
            ) : rosterItems.length > 0 ? (
              // variant="member": these are MEMBERS, not pledgers. Cards open the
              // person's profile (a member may have no pledge certificate to open)
              // and only ring the ones who actually pledged.
              <PledgerGrid items={rosterItems} variant="member" />
            ) : (
              <div className="text-center py-12">
                {org.blurb && <p className="mb-4 text-muted-foreground">{org.blurb}</p>}
                <p className="text-lg font-semibold"><Trans>Be the first to join</Trans></p>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </PageFrame>
    </div>
  );
}

function renderWithLinks(text: string) {
  return text.split(URL_RUN).map((chunk, i) => {
    if (i % 2 === 0) return chunk;
    const [href, tail] = splitTrailingPunctuation(chunk);
    return (
      <span key={`${chunk}-${i}`}>
        <a
          href={safeLinkHref(href)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-600 underline underline-offset-2 hover:text-blue-700"
        >
          {href.replace(/^https?:\/\//, "")}
        </a>
        {tail}
      </span>
    );
  });
}

/**
 * About tab — what this group IS. The Clarity Group Terms are NOT restated
 * here: they are the join gate and live on /groups/:slug/join (org-join-page.tsx).
 * The banner below names them and links there; it sits directly under the heading
 * rather than at the foot of the tab, because what a group runs on is the frame
 * for the description, not a footnote to it (founder decision, annotated
 * screenshot). The persistent header CTA is still the single route to membership
 * from this page — the banner link is not a second primary action (P955).
 */
function AboutSection({
  org,
  isMember,
  onJoin,
}: {
  org: Organization;
  isMember: boolean;
  onJoin: () => void;
}) {
  useLanguage();
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      {/* No "About {org.name}" heading: the org name is already the page H1 two
          rows up and the About tab is already labelled, so the heading restated
          the same words twice on one screen (founder decision, annotated
          screenshot). The tab itself is the heading. */}
      <div className="space-y-4 rounded-lg border border-border bg-card p-6 md:p-8">
        <p className="rounded-md border border-blue-200 bg-blue-50 px-4 py-3 text-sm leading-relaxed dark:border-blue-900 dark:bg-blue-950/40">
          <Trans>This group runs on the{" "}
          <Link
            to={isMember ? `/groups/${org.slug}/join` : `/groups/${org.slug}/join?view=terms`}
            className="font-medium text-blue-600 underline underline-offset-2 hover:text-blue-700 dark:text-blue-400"
          >
            Clarity Group Terms
          </Link>
          . Every member accepts them on joining.</Trans>
        </p>
        {isMember && (
          <p className="text-sm">
            <Link
              to={`/prepare?review=${encodeURIComponent(`/groups/${org.slug}`)}`}
              state={{ fromCaller: true }}
              className="font-medium text-blue-600 underline underline-offset-2 hover:text-blue-700 dark:text-blue-400"
              data-testid="review-how-we-talk"
            >
              <Trans>Review how we talk</Trans>
            </Link>
          </p>
        )}

        {org.description ? (
          org.description.split(/\n{2,}/).map((paragraph) => (
            /* break-words: a founder-authored body can carry a bare URL, which is one
               unbreakable line box. At 320px the repo link overflowed its own column by
               ~49px and stopped 4px short of the viewport edge (viewport QA). */
            <p key={paragraph.slice(0, 40)} className="text-base leading-relaxed break-words">
              {renderWithLinks(paragraph)}
            </p>
          ))
        ) : (
          <p className="text-base leading-relaxed text-muted-foreground">
            {org.blurb ?? t`A Clarity Group.`}
          </p>
        )}
      </div>

      {/* A reader who came for the case to join finishes the case HERE, at the
          bottom of a long body, with the header CTA scrolled off. Members see
          nothing: their action lives in the header's Manage membership. */}
      {/* Label is deliberately NOT "Join as member" — that is the header CTA's exact
          label (org-header.tsx), and two buttons sharing an accessible name on one
          page is both a duplicate to a reader and an ambiguous locator to every e2e
          spec that addresses the header one by role+name. Same action, different
          name, and the header keeps the canonical one. */}
      {!isMember && (
        <Button
          onClick={onJoin}
          className="min-h-11 w-full"
        >
          <Trans>Join this group</Trans>
        </Button>
      )}
    </div>
  );
}
