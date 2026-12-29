/**
 * @file shell-nav.ts
 * @description P1512: the signed-in shell's navigation model — the entries, their active rule and
 * the data behind their badges. ONE module read by the desktop sidebar and the phone bottom bar,
 * so the two can never list different destinations.
 *
 * A .ts file on purpose: components live in the sibling .tsx files, and mixing hooks and
 * constants into a component file breaks Fast Refresh (`react-refresh/only-export-components`).
 */
import { t } from '@lingui/core/macro';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  CalendarDaysIcon,
  LandmarkIcon,
  MessageSquareIcon,
  NewspaperIcon,
  ShapesIcon,
  UserIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';
import { useNavAuthState } from '@/hooks/use-nav-auth-state';
import { useUnreadSharedCount } from '@/app/hooks/useUnreadSharedCount';
import { useOpenLiveInvite } from '@/app/hooks/useOpenLiveInvite';
import { usePendingPartnerInvitationCount } from '@/app/hooks/usePendingPartnerInvitationCount';
import { useTonightsEvent, tonightsEventHref, type TonightsEvent } from '@/app/hooks/useTonightsEvent';
import { useHideTodaysStrip } from '@/app/components/layout/app-menu-override';
import { EVENTS_LIST_TO, EVENTS_NAV_TO, PRICING_PATHS, PUBLIC_NAV_GROUPS } from '@/app/components/layout/nav-links';
import { useChatUnreadCount } from '@/app/pages/chat/chat-state';
import { isCanvasPathname } from '@/lib/canvas-boxes';
import { profilePath } from '@/lib/profile-path';
import { useSupportAccess } from '@/app/hooks/use-support-access';

/** The feed (P1545). P1801: its entry is Feed, second; a signed-in "/" now lands on Chats, not here. */
export const FEED_PATH = '/feed';
/** The chat list and every conversation under it (P1545: was /home). P1801: where a signed-in "/" lands. */
export const CHATS_PATH = '/chats';
/** Letters and canvases (P1545: replaces /letters). */
export const ARTIFACTS_PATH = '/artifacts';

export type ShellEntryId = 'feed' | 'chats' | 'groups' | 'artifacts' | 'events' | 'partners' | 'profile';

export interface ShellEntry {
  id: ShellEntryId;
  label: string;
  /** null while the profile (slug) is still loading: the slot is held but inert. */
  to: string | null;
  Icon: LucideIcon;
  active: boolean;
  /** Blue count pill, hidden at 0. */
  badge: number;
  /** aria-label suffix, e.g. "unread" gives "Letters, 3 unread". */
  badgeNoun: string;
}

/** True when `pathname` is under `prefix` (the route itself or a child), never a lookalike sibling. */
function isUnder(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** A sent letter's overview and a letter's results: both are reached from, and go back to, Artifacts. */
const LETTER_ARTIFACT_PATH = /^\/letter\/[^/]+\/(overview|results)\/?$/;

/**
 * P1939: the rest of the address after your own profile (`""`, `"/stories"`, `"/partners/"`), or null when the address
 * is not your own profile. The profile segment is compared with your handle without regard to case, as the router and
 * the profile lookup treat it, or with your profile id, since some links still address a profile by id.
 */
function ownProfileRest(pathname: string, slug: string | null, ownId: string | null): string | null {
  const m = /^\/p\/([^/]+)(\/.*)?$/i.exec(pathname);
  if (!m) return null;
  let segment: string;
  try {
    segment = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  const mine = (slug !== null && segment.toLowerCase() === slug.toLowerCase()) || (ownId !== null && segment.toLowerCase() === ownId.toLowerCase());
  return mine ? (m[2] ?? '') : null;
}

/** "/partners", "/partners/" or below: the Partners entry's page. */
const PARTNERS_REST = /^\/partners(\/|$)/i;

/** Active rule per entry. Pure, so it can be tested without rendering. */
export function isShellEntryActive(id: ShellEntryId, pathname: string, slug: string | null, ownId: string | null = null): boolean {
  switch (id) {
    case 'feed':
      return pathname === FEED_PATH;
    case 'chats':
      // Chats owns the list and every conversation under it (/chats/c/...).
      return isUnder(pathname, CHATS_PATH);
    case 'groups':
      // Groups owns /groups and its subtree. Events has its own entry now, so the event routes no
      // longer light Groups (isEventsNavActive in nav-links still serves the top nav).
      return isUnder(pathname, EVENTS_NAV_TO);
    case 'artifacts':
      // A canvas page (/p/:handle/canvas/:name) sits under a profile address but is an artifact, not a profile;
      // a letter's overview and results are its own pages, also artifacts.
      return isUnder(pathname, ARTIFACTS_PATH) || isCanvasPathname(pathname) || LETTER_ARTIFACT_PATH.test(pathname);
    case 'events':
      return isUnder(pathname, '/events');
    case 'partners': {
      const rest = ownProfileRest(pathname, slug, ownId);
      return rest !== null && PARTNERS_REST.test(rest);
    }
    case 'profile': {
      // Your own profile only (P1939): another person's profile is no entry's page. Partners pages belong to the
      // Partners entry and a canvas page to Artifacts.
      if (/^\/me\/?$/i.test(pathname)) return true;
      const rest = ownProfileRest(pathname, slug, ownId);
      return rest !== null && !PARTNERS_REST.test(rest) && !isCanvasPathname(pathname);
    }
  }
}

/**
 * The entries every shell surface lists, in order, with live badges. Partners and My Profile need
 * the profile's slug: while it loads (isProfilePending) they are inert slots with `to: null`; with
 * a settled profile that has no slug Partners is omitted rather than rendered as a broken link.
 *
 * Tools is NOT here: it is the Links menu component (EventLinksButton), not a route.
 */
export function useShellEntries(): ShellEntry[] {
  const { pathname } = useLocation();
  const { slug, isProfilePending, user } = useNavAuthState();
  const ownId = user?.id ?? null;
  // P1545: the Artifacts badge is unread "Shared with you" (letters sent to you + canvases shared with you).
  const { count: unreadShared } = useUnreadSharedCount();
  const { invite } = useOpenLiveInvite();
  const { count: partnerInviteCount } = usePendingPartnerInvitationCount();
  // P1512: unread chats ride on the Chats entry (0 outside the chat provider).
  const unreadChats = useChatUnreadCount();
  // P1542: on today's event's own pages the sidebar lights "Today's event", so Events stands down (one active row).
  useSupportAccess(); // P1555: asked with the shell, so the menu's Help row is there when the menu opens
  const todaysSlug = useTonightsEvent()?.slug ?? null;
  const onTodays = isOnEventPages(pathname, todaysSlug);

  const make = (
    id: ShellEntryId,
    label: string,
    to: string | null,
    Icon: LucideIcon,
    badge = 0,
    badgeNoun = 'unread',
  ): ShellEntry => ({ id, label, to, Icon, active: to !== null && isShellEntryActive(id, pathname, slug, ownId) && !(id === 'events' && onTodays), badge, badgeNoun });

  // P1801: Chats first, then Feed (a newspaper, not RSS); each surface still picks its own ids and order below.
  const entries: ShellEntry[] = [
    make('chats', t`Chats`, CHATS_PATH, MessageSquareIcon, unreadChats, unreadChats === 1 ? t`unread chat` : t`unread chats`),
    make('feed', t`Feed`, FEED_PATH, NewspaperIcon),
    make('groups', t`Groups`, EVENTS_NAV_TO, LandmarkIcon),
    // The open live invite is a row at the top of Shared with you, so it counts there too.
    make('artifacts', t`Artifacts`, ARTIFACTS_PATH, ShapesIcon, unreadShared + (invite ? 1 : 0)),
    make('events', t`Events`, EVENTS_LIST_TO, CalendarDaysIcon),
  ];
  if (isProfilePending) {
    entries.push(make('partners', t`Partners`, null, UsersIcon));
  } else if (slug) {
    entries.push(
      make(
        'partners',
        t`Partners`,
        `${profilePath(slug)}/partners`,
        UsersIcon,
        partnerInviteCount,
        partnerInviteCount === 1 ? t`pending invitation` : t`pending invitations`,
      ),
    );
  }
  entries.push(make('profile', t`My Profile`, isProfilePending ? null : slug ? profilePath(slug) : '/me', UserIcon));
  return entries;
}

/**
 * The phone bottom bar's tabs, in order. "Me" is the bar's own last tab, not an entry.
 * P1543: Events replaces Groups on the phone bar (founder, 2026-10-22). Groups stays one tap away in the
 * Me sheet, which lists whatever the bar lacks. P1545: Chats its own tab, Artifacts replaces Letters.
 * P1801 (founder, 2026-12-08): Chats is first and where "/" lands; Home became Feed, second.
 */
export const PHONE_TAB_IDS: readonly ShellEntryId[] = ['chats', 'feed', 'events', 'artifacts'];

/**
 * The desktop sidebar's own entries, in order (3c X1): the phone bar's destinations plus My Profile. Partners and Groups are not here: they live
 * under the avatar, which is the active control on their pages. The shared entry list above stays complete; each surface picks its ids.
 */
// Help is not here: it is a row of the avatar menu (founder 2026-12-18).
export const SIDEBAR_ENTRY_IDS: readonly ShellEntryId[] = ['chats', 'feed', 'events', 'artifacts', 'profile'];

/**
 * The destinations a surface's own nav already links to. The menus behind it (the phone Me sheet, the
 * desktop avatar menu) leave these out instead of listing them a second time; deriving the set from
 * the entries means a menu can never drift from the nav it sits beside. `ids` narrows to a surface
 * that lists only some entries (the phone bar); omitted, every entry counts (the desktop sidebar).
 */
export function shellNavDestinations(entries: readonly ShellEntry[], ids?: readonly ShellEntryId[]): string[] {
  return entries.filter(e => e.to !== null && (!ids || ids.includes(e.id))).map(e => e.to as string);
}

/** The public-site groups a member reaches through the "ClarityPledge website" row, not through the shell's menus. */
const WEBSITE_GROUPS: readonly string[] = ['use-cases', 'learn'];
/** ...and Pledgers, which the website's own menu lists. */
const WEBSITE_PATHS: readonly string[] = ['/pledgers'];

/**
 * What the shell's menus (the phone Me sheet, the desktop avatar menu) leave out of the public sections:
 * everything the surface's own nav lists, plus what lives on the public website (Use cases, Learn,
 * Pledgers), which one "ClarityPledge website" row now opens.
 */
export function shellMenuOmissions(entries: readonly ShellEntry[], ids?: readonly ShellEntryId[]): string[] {
  const website = PUBLIC_NAV_GROUPS.filter(g => WEBSITE_GROUPS.includes(g.id)).flatMap(g => g.items.map(i => i.to as string));
  return [...shellNavDestinations(entries, ids), ...website, ...WEBSITE_PATHS];
}

/** P1542: true on the event's own page or any page under it (room, close, prepare, confirm...). */
export function isOnEventPages(pathname: string, eventSlug: string | null): boolean {
  return !!eventSlug && isUnder(pathname, `/events/${eventSlug}`);
}

/**
 * Today's event for the shell: the same event the top nav's "Today's event" button showed, with
 * the same two exclusions — never on the page it points to (the page already is where the button
 * would go), and never on the paid-offer pages (P1351). Null when there is nothing to show.
 */
export function useShellTodaysEvent(opts?: { keepOnOwnPage?: boolean }): { event: TonightsEvent; href: string; current: boolean } | null {
  const event = useTonightsEvent();
  const { pathname } = useLocation();
  if (!event || PRICING_PATHS.includes(pathname)) return null;
  const href = tonightsEventHref(event);
  // P1542: the desktop sidebar keeps the row on the event's own pages, as the active row (opts.keepOnOwnPage).
  if (pathname === href && !opts?.keepOnOwnPage) return null;
  return { event, href, current: isOnEventPages(pathname, event.slug) };
}

/**
 * P1542 round 6b: on a page INSIDE the event the phone's "Today's event" strip points to (its room, learning, feedback,
 * thank-yous), the strip only points where the person already is and competes with the screen's one action, so the
 * page hides it. Opt-in per page (`on`), so pages that keep P1433 D1's strip on the event's own pages are unchanged.
 */
export function useHideTodaysStripForEvent(eventSlug: string | null | undefined, on: boolean): void {
  const todays = useTonightsEvent();
  useHideTodaysStrip(on && !!eventSlug && todays?.slug === eventSlug);
}

/**
 * Log out from a shell surface, then land on "/" (which sends a signed-out visitor to the feed).
 * A failed sign-out leaves the person where they are; the menu that called it closes either way.
 */
export function useShellSignOut(): () => Promise<void> {
  const { signOut } = useNavAuthState();
  const navigate = useNavigate();
  return async () => {
    try {
      await signOut();
      navigate('/');
    } catch {
      /* signed in still: stay on the page */
    }
  };
}
