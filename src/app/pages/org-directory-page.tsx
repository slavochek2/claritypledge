/**
 * @file org-directory-page.tsx
 * @description P1060 D5: /groups — a directory of every PUBLIC Clarity Group.
 * Closes by name the follow-up decisions.md 2026-07-23 [product] deferred
 * ("Deferred to followups: user-facing org creation, discovery index (/org)…" —
 * that entry names the pre-P1193 path; the route is /groups now).
 * The condition that deferral waited for is the same one that widened P1060: a
 * second group exists, and with no directory it is reachable only by
 * knowing its URL.
 *
 * EXPLICITLY A LISTING, NEVER A CREATION SURFACE. p1010 Decision 7 stands: no
 * "create group" affordance appears here, signed in or out. The
 * create-org gap is real, named in the spec, and owned by nobody yet — it does
 * not get quietly solved by this page.
 *
 * Readable signed-out, like the org pages themselves. The ONLY signed-in delta
 * is a membership badge on the cards you belong to.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { plural, t } from "@lingui/core/macro";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRightIcon, CalendarDaysIcon, UsersIcon } from "lucide-react";
import { SEO } from "@/app/components/seo";
import { ClarityPageLoader } from "@/components/ui/clarity-loader";
import { OrgParticipantRow } from "@/app/components/organizations/org-participant-row";
import { groupsRead } from "@/app/data/offline-reads";
import { readThrough } from "@/lib/offline-read-cache";
import { useOfflineReadState } from "@/app/hooks/use-offline-read-state";
import { NeedsConnection } from "@/app/components/offline/needs-connection";
import { DETAILS_BUTTON_CLASS } from "@/app/components/shared/card-action-classes";
import { OrgInitials } from "@/app/components/organizations/org-initials";
import { PageFrame, PageHeader } from "@/app/components/layout/page-header";
import type {
  Organization,
  OrgEventSummary,
  OrgParticipation,
} from "@/app/data/organizations-service.interface";

export function OrgDirectoryPage() {
  useLanguage();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  // P1060 review (HIGH): a failed getMemberCounts must not print "0 members" on
  // every card. `null` = the whole fetch failed (unknown); a missing key inside a
  // successful fetch still means a genuine zero.
  const [memberCounts, setMemberCounts] = useState<Record<string, number> | null>({});
  const [participation, setParticipation] = useState<Record<string, OrgParticipation>>({});
  const [myOrgIds, setMyOrgIds] = useState<Set<string>>(new Set());
  const [eventSummaries, setEventSummaries] = useState<Record<string, OrgEventSummary>>({});

  // P1369 Scope v2: read through the offline cache — the directory as last seen, with the strip,
  // or needs-connection; never an endless loader. The cache partition is the viewer's own.
  const offlineRead = useOfflineReadState();
  const { apply: applyRead, live: markLive, reconnectKey } = offlineRead;

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const r = groupsRead();
        const show = (dir: NonNullable<Awaited<ReturnType<typeof r.fetch>>>) => {
          setLoadError(false);
          setOrgs(dir.orgs);
          setMemberCounts(dir.memberCounts);
          setParticipation(dir.participation);
          setMyOrgIds(new Set(dir.myOrgIds));
          setEventSummaries(dir.eventSummaries);
        };
        const read = await readThrough(r.type, r.id, r.fetch, {
          // P1337: a slow network's late answer replaces the saved copy.
          onLate: late => {
            if (cancelled || !late) return; // the directory never comes back "not found"
            markLive();
            show(late);
          },
        });
        if (cancelled) return;
        const dir = applyRead(read);
        if (!dir) return;
        show(dir);
      } catch (err) {
        if (!cancelled) {
          console.error("Failed to load organizations", err);
          setLoadError(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [reconnectKey, applyRead, markLive]);

  if (!loading && offlineRead.offlineMiss) {
    return <NeedsConnection />;
  }

  // P1586: nothing of the page is drawn yet, so the one page loader.
  if (loading) return <ClarityPageLoader />;

  return (
    <div className="min-h-screen">
      <SEO
        title={t`Clarity Groups`}
        description={t`Communities practising calibrated communication together.`}
        url="/groups"
      />
      <PageFrame>
        <PageHeader
          title={t`Clarity Groups`}
          description={t`Communities practising calibrated communication together. Go into one to see its events and members.`}
        />
        <div className="space-y-8">
        {loadError ? (
          <p className="text-base text-muted-foreground">
            <Trans>We couldn't load the groups. Please try again.</Trans>
          </p>
        ) : orgs.length === 0 ? (
          <p className="text-base text-muted-foreground"><Trans>No groups yet.</Trans></p>
        ) : (
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {orgs.map((org) => (
              <li key={org.id}>
                <OrgCard
                  org={org}
                  memberCount={memberCounts === null ? null : (memberCounts[org.id] ?? 0)}
                  participation={participation[org.id]}
                  eventSummary={eventSummaries[org.id]}
                  isMine={myOrgIds.has(org.id)}
                />
              </li>
            ))}
          </ul>
        )}

        <p className="text-sm text-muted-foreground">
          <Trans>Looking for a single event?{" "}
          <Link
            to="/events/list"
            className="font-medium text-blue-600 underline underline-offset-2 hover:text-blue-700"
          >
            Browse all events
          </Link>.</Trans>
        </p>
        </div>
      </PageFrame>
    </div>
  );
}

/** Exported for P1389's community ask, which shows it static (`asStatic`): joining happens
 *  inside the evening close, so the card is never a way out of it. */
export function OrgCard({
  org,
  memberCount,
  participation,
  eventSummary,
  isMine,
  asStatic = false,
}: {
  org: Organization;
  /** null = counts could not be loaded; render no count rather than a false 0. */
  memberCount: number | null;
  participation?: OrgParticipation;
  eventSummary?: OrgEventSummary;
  isMine: boolean;
  /** P1389: information only (the evening close) — no link, no hover, no "Open". */
  asStatic?: boolean;
}) {
  useLanguage();
  const pastCount = eventSummary?.pastCount ?? 0;

  return (
    <div
      data-testid="org-card"
      className={asStatic
        ? "relative flex h-full flex-col gap-3 rounded-lg border border-border bg-card p-4"
        : "group relative flex h-full flex-col gap-3 rounded-lg border border-border bg-card p-5 transition-all duration-200 hover:shadow-lg hover:border-blue-500/50 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-offset-2"}
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="flex min-w-0 gap-3">
          <OrgInitials name={org.name} />
          <div className="min-w-0">
            {/* Stretched-link pattern: this named Link stays the ONE accessible
                link (keyboard-reachable, Enter activates) — the a11y contract the
                comment it replaces was protecting. The ::after pseudo-element
                below covers the whole card for pointer users, without dragging
                avatars/counts into the link's accessible name. */}
            {asStatic ? (
              <p className="text-lg font-semibold">{org.name}</p>
            ) : (
              <Link
                to={`/groups/${org.slug}`}
                className="rounded text-lg font-semibold underline-offset-2 after:absolute after:inset-0 after:content-[''] hover:text-blue-600 hover:underline focus-visible:outline-none"
              >
                {org.name}
              </Link>
            )}
          </div>
        </div>
        {/* The ONLY signed-in delta (UX reference Screen B). Membership is a
            status, not a success — green is reserved for success states only
            (design-system.md), so this uses the neutral/muted token instead.
            Carries its own text, never color alone (WCAG 1.4.1). */}
      </div>
      {isMine && (
        <span
          data-testid="org-membership-badge"
          className="w-fit rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
        >
          <Trans>You're a member</Trans>
        </span>
      )}

      {/* D7: a NULL blurb renders as ABSENCE — no placeholder string, no
          "A Clarity Group." filler. The line is simply not there. */}
      {org.blurb && <p className="text-sm text-muted-foreground">{org.blurb}</p>}

      <OrgParticipantRow participation={participation} />

      {/* Meta row. The member count carries the same person glyph the org header
          gives it — one fact, one rendering, on both surfaces. */}
      <p className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        {/* P1060 review (HIGH): unknown count renders as absence, not as "0 members". */}
        {memberCount !== null && (
          <span className="inline-flex items-center gap-1.5">
            <UsersIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
            {plural(memberCount, { one: '# member', other: '# members' })}
          </span>
        )}
        {pastCount > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <CalendarDaysIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
            {plural(pastCount, { one: '# past event', other: '# past events' })}
          </span>
        )}
      </p>

      {!asStatic && <div className="flex items-center justify-end gap-3 border-t border-border pt-3">
        {/* P1204: purely decorative wayfinding now that the card itself is the
            click target (stretched link above) — an interactive element here
            would be a second, nested interactive target inside the stretched
            link, which is invalid. tabIndex/aria-hidden already made it
            non-reachable; dropping the <Link> wrapper makes that literal.
            P1366 (founder, 2026-09-29): it LOOKS like the list cards' outlined `Details →`
            button — the same shared classes — and reads as hovered when the card is hovered.
            It stays a span: still decorative, still aria-hidden, still not a tab stop. */}
        <span
          aria-hidden="true"
          className={`${DETAILS_BUTTON_CLASS} group-hover:bg-muted`}
        >
          <Trans>Open</Trans>
          <ArrowRightIcon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>}
    </div>
  );
}
