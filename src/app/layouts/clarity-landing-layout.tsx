import { useLanguage } from "@/i18n/use-language";
import { ReactNode } from "react";
import { isCanvasPathname } from '@/lib/canvas-boxes';
import { useLocation, useSearchParams } from "react-router-dom";
import { SimpleNavigation } from "@/app/components/layout/simple-navigation";
import { AppSidebar } from "@/app/components/layout/app-shell/app-sidebar";
import { InShellContentContext } from "@/components/ui/loader-context";
import { useSidebarCollapsed } from "@/app/components/layout/app-shell/sidebar-collapse";
import { useShellTodaysEvent } from "@/app/components/layout/app-shell/shell-nav";
import { ShellTopBar, ShellTopBarProvider } from "@/app/components/layout/app-shell/shell-top-bar";
import { EventLinksMenu } from "@/app/components/layout/event-links-menu";
import { isPublicSitePath } from "@/app/components/layout/nav-links";
import { BottomNav } from "@/app/components/layout/bottom-nav";
import { isBottomNavHiddenRoute } from "@/app/components/layout/bottom-nav-routes";
import { keepsCompactChrome, useShellOverrides } from "@/app/components/layout/app-menu-override";
import { LegalFooter } from "@/app/components/layout/legal-footer";
import { ClarityFooter } from "@/app/components/layout/clarity-footer";
import { OfflineStrip } from "@/app/components/offline/offline-strip";
import { useOfflineStripShown } from "@/app/contexts/offline-status-context";
import { ActiveSessionBanner } from "@/app/components/session/active-session-banner";
import { RoomCaptureBarSlot } from "@/app/components/session/room-capture-bar-slot";
import { CallBarSlot } from "@/app/components/calls/call-bar-slot";
import { barStickyTop } from "@/app/components/session/bar-sticky-top";
import { Toaster } from "@/components/ui/sonner";
import { useNavAuthState } from "@/hooks/use-nav-auth-state";
import { useActiveSession } from "@/hooks/use-active-session";
import { LiveSessionProvider } from "@/app/contexts/live-session-context";
import { useRoomCapture } from "@/app/contexts/room-capture-context";
import { isImmersiveLetterRoute as matchImmersiveLetterRoute } from "@/app/layouts/immersive-letter-route";
import { liveRouteKinds } from "@/app/layouts/live-routes";

/**
 * P1323: is this page somewhere a person is USING the thing, or READING ABOUT it?
 *
 * `product` gets the Links menu — the product's standing index of point collections,
 * letters and tools. `public` does not.
 *
 * Signed-out is NOT the test. An anonymous attendee who followed a link to
 * `/stake/cmp7` during an event is on a product surface and needs the index more than a
 * signed-in founder does.
 *
 * WHY A REQUIRED PROP AND NOT A LIST. Founder, 2026-09-16: "What I want is minimizing
 * future decisions or future mistakes when we create and modify pages... it needs to be
 * sustainable." An allow-list and a deny-list fail the same way — a route is added, the
 * list is not updated, and nothing says so. `SimpleNavigation` has exactly one render
 * site (below), so this layout is a real chokepoint: making the prop required puts the
 * question in the same diff that creates the route, where whoever is writing it has the
 * most context.
 *
 * ENFORCEMENT, measured 2026-09-16 — read this before trusting the prop. `vite build` uses
 * esbuild and does not typecheck, so a required prop alone is enforced only by an IDE or a
 * manual `tsc`. What makes it mechanical is a dedicated rule inside `scripts/typecheck-gate.sh`
 * (pre-commit AND CI): it blocks a `surface` that is MISSING (TS2741 / TS2739 / the multi-line
 * TS2769 `createElement` form) or INVALID (TS2322 against `ClarityLayoutSurface`), proven by
 * the scenarios in `scripts/test-typecheck-gate.sh`. If that rule is ever removed, this prop
 * becomes advisory again. (An earlier version of this comment named a separate
 * `surface-prop-gate.sh` that never existed — adversarial review, Opus.)
 */
export type ClarityLayoutSurface = 'product' | 'public';

interface ClarityLandingLayoutProps {
  children: ReactNode;
  /** Required — see ClarityLayoutSurface. */
  surface: ClarityLayoutSurface;
  /** P665: When true, render children inside LiveSessionProvider with Toaster but without nav/footer/padding */
  chromeFree?: boolean;
  /** When true, nav shows only logo + avatar — hides nav links, CTA, and hamburger. Used on /letter/:id. */
  compact?: boolean;
  /** When true, nav shows only the logo — hides everything else including BottomNav. Used on /intro. */
  logoOnly?: boolean;
  /** P1542 (founder, 2026-10-23): a compact page that a signed-in person still sees inside the signed-in shell
   *  (sidebar on desktop, bottom tabs on phone). The event room. Signed out it keeps the compact top nav. */
  roomShell?: boolean;
}

export function ClarityLandingLayout({ children, surface, chromeFree, compact, logoOnly, roomShell }: ClarityLandingLayoutProps) {
  const [searchParams] = useSearchParams();

  // Embed mode: strip all page chrome (nav, footer, bottom nav)
  const isEmbed = searchParams.get('embed') === 'true';

  if (isEmbed) {
    return <>{children}</>;
  }

  // P665: Chrome-free mode for letter routes — keeps LiveSessionProvider + Toaster
  if (chromeFree) {
    return (
      <LiveSessionProvider>
        <OfflineStrip />
        <main className="min-h-screen bg-background text-foreground">
          {children}
        </main>
        <Toaster />
      </LiveSessionProvider>
    );
  }

  return (
    <LiveSessionProvider>
      <ClarityLandingLayoutInner surface={surface} compact={compact} logoOnly={logoOnly} roomShell={roomShell}>{children}</ClarityLandingLayoutInner>
    </LiveSessionProvider>
  );
}

/**
 * Inner layout component — must be inside LiveSessionProvider
 * so useActiveSession can access the session context.
 */
/** Pages that fill the screen exactly: the chat list, a conversation, a thread, and Support (P1555). */
function isChatHomePath(path: string): boolean {
  return path === "/chats" || path === "/support" || path.startsWith("/chats/");
}

function ClarityLandingLayoutInner({ children, surface, compact, logoOnly, roomShell }: { children: ReactNode; surface: ClarityLayoutSurface; compact?: boolean; logoOnly?: boolean; roomShell?: boolean }) {
  useLanguage();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { showUserMenu, isProfilePending, sessionChecked, isLoading: authLoading, hasStoredSession } = useNavAuthState();
  // P1539: while auth is unresolved the footer decision is not made yet. LegalFooter is a signed-out
  // element; showing it during the check flashed it at signed-in people. Signed-out visitors get it
  // once auth settles; product routes (/chats*) never get it.
  const authPending = authLoading || !sessionChecked;
  // P1421: the bottom nav renders while a verified user's profile is still loading,
  // so the padding that clears it must be there too.
  const showSignedInChrome = showUserMenu || isProfilePending;

  // P1512: collapsed state lives here — the sidebar draws it, the content column pads by it.
  const [sidebarCollapsed, toggleSidebar] = useSidebarCollapsed();
  // P1512: an event-day strip rides on the phone bottom bar, so the content must clear it too.
  const todaysEvent = useShellTodaysEvent();

  // P511: Restore active session from localStorage on mount + track state
  const { hasActiveSession } = useActiveSession();
  // P1307 D9: the room transcription bar takes the same in-flow slot as the /live bar.
  const { barVisible: roomBarVisible } = useRoomCapture();
  // P1369: the strip is in flow above the fixed nav and carries the status-bar inset, so
  // while it shows <main> only has to clear the nav row itself.
  const offlineStripShown = useOfflineStripShown();

  // P1392: the builders landing moved from "/" (now a redirect to /feed) to /builders.
  const isLandingPage = location.pathname === "/" || location.pathname === "/builders";
  // P1392: the feed is the homepage, so signed-out visitors get the site footer there too.
  const showSiteFooter = isLandingPage || (location.pathname === "/feed" && !showUserMenu);
  // P987: routes whose hero carries its OWN nav offset (pt-24 lg:pt-28) and sizes itself
  // to lg:min-h-screen. <main>'s nav padding must not stack on top: 100vh measured from
  // 80px down overflows the fold by exactly the nav height, pushing the hero's
  // bottom-anchored scroll cue out of view.
  // Keep this separate from isLandingPage — that flag ALSO selects the footer (below).
  // Add a route here only if its hero has both properties.
  // P1671/P1674: /builders, /hiring, /coach and /founder render the text-only fable hero, which does
  // NOT carry its own nav offset, so they keep main's padding (/builders stays in isLandingPage for the footer).
  const heroOwnsTopOffset = location.pathname === "/";
  const isAlternativeLandingPage = location.pathname === "/alternative";
  // P1149: /transcribe's room view uses the same technique as /live — its own sticky
  // top bar (rendered only in the room sub-state) overlaps this component's fixed
  // SimpleNavigation once main's top padding is removed, swapping in an End Session
  // control the same way /live's LiveSessionBanner replaces the "Start a Clarity
  // Session" CTA. Folded into isLivePage rather than a parallel flag so it picks up
  // every gate below (padding, footer, ActiveSessionBanner, h-screen) for free —
  // same pattern isReadyPage/isMeetingTermsPage already use for multi-route matches.
  // This component only sees location.pathname, not the page's own sub-state — adding a
  // route here applies every gate to ALL of that route's sub-states. Audit each one.
  // P1512: Home (the chat list, a conversation, a thread) fills the screen exactly: the page inside
  // is a flex column, so the offline strip, the session banner and the room bar take their height
  // from it instead of pushing the composer below the fold.
  const isChatHome = isChatHomePath(location.pathname);
  const { live: isLiveRoute, transcribe: isTranscribeRoute, fixedHeight: isLivePage } = liveRouteKinds(location.pathname);
  // P852/P888: only the IMMERSIVE letter routes suppress chrome — reading
  // (/letter/:id, UUID or shortcode per P772) and compose (/letter/:docId/compose).
  // Results + overview keep the top nav by design (P699/P700); preview + confirm
  // are chromeFree via prop (P665/P684) and never reach this component.
  // A bare startsWith("/letter/") here swept results/overview in — that was P888.
  // P932: a completed letter stamps ?done=1 — the reading experience is over, so a
  // logged-in receiver leaves immersive mode and the app menus (top nav + bottom nav)
  // return, letting them be directed onward. Gated on showUserMenu so anonymous
  // one-to-many completers stay fully immersive (they have no app menu, and surfacing
  // the public Sign-in nav on their closure would be a regression). Reading/compose
  // (no ?done) stay immersive for everyone.
  const letterDone = searchParams.get('done') === '1' && showUserMenu;
  // The rule lives in immersive-letter-route.ts because room capture pauses on exactly these
  // screens (P1307 D13) — two readers, one definition.
  const isImmersiveLetterRoute = matchImmersiveLetterRoute(location.pathname, location.search, showUserMenu);
  // P1542: a page on a focus route that declares itself a destination (a hike's registration thank-you and end
  // of learning) gets the app menu. Only the menu decisions read this; room capture still pauses on the route.
  // P1542 round 5b: no strip, no room reserved for it.
  const { chromeImmersive, bottomNavRoute, todaysStripShown } = useShellOverrides(
    isImmersiveLetterRoute, isBottomNavHiddenRoute(location.pathname, location.search), todaysEvent);
  // Pages that have their own navigation (skip layout nav)
  const hasOwnNavigation = isAlternativeLandingPage;
  // Landing page needs nav but no top padding (hero goes to top)
  // Exception: when active session banner is showing, landing page needs padding
  // so the banner isn't hidden behind the fixed nav
  // P852: immersive letter routes are full-immersive — no brand nav, no top padding,
  // no ActiveSessionBanner (it would collide with the fixed letter progress bar
  // moved to top-0). Exit affordance lives inside the letter's own progress bar row.
  const hasVisibleBanner = (hasActiveSession || roomBarVisible) && !isLivePage && !isImmersiveLetterRoute;
  const needsTopPadding = !hasOwnNavigation && !isLivePage && !chromeImmersive && (!heroOwnsTopOffset || hasVisibleBanner);
  // P113: Add bottom padding for mobile when logged in (for bottom nav)
  // P1387: and only where the BottomNav actually shows — same rule, one source.
  // P1512: the public website (landing, audience pages, manifesto, About, Pledgers) read while signed in keeps
  // the PUBLIC top nav, with "Open app" and "Log out" on its right (like notion.com signed in): no sidebar,
  // no bottom bar. Product routes (Feed, Groups, Events, Letters, profile, chat) keep the shell.
  const publicSiteView = surface === 'public' && showSignedInChrome && !compact && !logoOnly && isPublicSitePath(location.pathname);
  // P1539: a device with a stored session whose chrome is not yet decidable (no verified hint, so no sidebar or bottom
  // bar is drawn) still reserves the shell's geometry on product routes: the column offset, the top and bottom
  // padding, and the in-content loader. The loader then sits where it will stay when the shell mounts, instead of
  // jumping from the viewport centre to the content column centre. Nothing signed-in is DRAWN on this evidence.
  const shellExpected = surface === 'product' && !showSignedInChrome && hasStoredSession && authPending;
  const chromeExpected = showSignedInChrome || shellExpected;
  const needsBottomPadding = chromeExpected && !publicSiteView && !isLivePage && !logoOnly && bottomNavRoute;
  // P1512: the signed-in shell. A signed-in person on a normal product/public route gets the
  // sidebar (desktop) and bottom bar (phone) INSTEAD of the top nav, so each route shows exactly
  // one navigation. Everything that keeps its own chrome is excluded: the compact room pages, the
  // logo-only intro, /live, immersive letters, and pages with their own navigation.
  // A completed letter (?done=1) leaves compact mode and so enters the shell, as it re-enters the menus.
  // P1542 (founder, 2026-10-23, fourth request): the event room (room, ready, arriving, meet) is no longer
  // excluded — `roomShell` puts it inside the shell like every other signed-in page. /host stays compact.
  const shellEligible = !publicSiteView && !hasOwnNavigation && !isLiveRoute && !chromeImmersive
    && !keepsCompactChrome(compact, letterDone, roomShell) && !logoOnly;
  const signedInShell = showSignedInChrome && shellEligible;
  // P1539: the shell's box (padding, offset, loader) without its drawn chrome — see shellExpected.
  const shellFrame = chromeExpected && shellEligible;
  // P1512: inside the shell the top bar (shell-top-bar.tsx, in <main>) is the ONLY top chrome on every device —
  // focus pages that hide the phone bottom bar no longer add the logo top nav above it (one bar, not two). So
  // no page sits under a fixed nav: sticky/fixed offsets that hard-code the old nav height (see index.css) drop to
  // the safe-area edge, and <main> only clears the status-bar inset.
  const shellTopNav = "none";
  // The bars in the column (room capture, P1711 call) sit under the same top chrome, so they share one offset.
  const barTopNav = signedInShell ? shellTopNav : "all";
  const shellTopPadding = offlineStripShown ? "" : "pt-[env(safe-area-inset-top)]";
  const topPadding = shellFrame
    ? shellTopPadding
    : needsTopPadding ? (offlineStripShown ? "pt-16 lg:pt-20" : "pt-[calc(4rem+env(safe-area-inset-top))] lg:pt-[calc(5rem+env(safe-area-inset-top))]") : "";
  const bottomPadding = needsBottomPadding ? (todaysStripShown ? "pb-[7.5rem] lg:pb-0" : "pb-20 lg:pb-0") : "";
  // P1512: the top bar belongs to every shell page except Home, whose chat screens draw their own header.
  const showShellTopBar = signedInShell && !isChatHome && !isTranscribeRoute;   // /transcribe draws its own header
  // P1595: --shell-sidebar-w carries the same width to fixed descendants (the content loader centres on the column).
  const shellColumnPadding = shellFrame
    ? (sidebarCollapsed ? "lg:pl-16 lg:[--shell-sidebar-w:4rem]" : "lg:pl-[248px] lg:[--shell-sidebar-w:248px]")
    : "";
  // P1024: matches `/meet`. This guard was written for `/terms` in P1016 and the route
  // was renamed under it — a rename that silently switched the footer back ON for the one
  // page whose whole design depends on it being off. `/terms-of-service` is a different,
  // genuinely legal page and must keep its footer, so the anchors stay.
  //
  // P1114 rev2: also matches the room's own `/events/:slug/meet` — the `compact` prop
  // alone only silences the top nav (SimpleNavigation above), never the footer, so the
  // room's three routes need the same path-based guard the standalone pages use. A
  // signed-out visitor on the gate screen surfaced this: LegalFooter still rendered
  // below the fold (found via a Playwright DOM match, not visually — the gate's centred
  // layout pushed it out of the viewport, which is why a screenshot alone didn't catch it).
  const isMeetingTermsPage = /^\/(meet|events\/[^/]+\/meet)\/?$/.test(location.pathname);
  // P1077: /ready is the same single-focus surface as /meet — one question, one action —
  // the footer's site links would compete with that. P1114 rev2: also matches the room's
  // own `/events/:slug/ready`, and the gate itself (`/events/:slug/room`) — same reasoning.
  const isReadyPage = /^\/(ready|events\/[^/]+\/(ready|room))\/?$/.test(location.pathname);
  // P1508: the canvas is a full-width working surface; the legal links add nothing under it.
  const isCanvasPage = isCanvasPathname(location.pathname);
  return (
    /**
     * P1323: the Links provider wraps the WHOLE layout — nav and page children alike.
     *
     * It used to wrap only the <nav> inside SimpleNavigation, which left the page's own
     * children outside it. A page that draws its own sticky header over the nav
     * (/transcribe/:code, /live/:code — the guard below deliberately does NOT hide the nav
     * there, it is merely covered) therefore had no way to render the one trigger in its
     * own chrome without portalling. From here, such a page calls useLinksTriggerOverride
     * and renders <EventLinksButton owner="page" />; the nav's instances stand down, so
     * there is still exactly one trigger node in the DOM.
     *
     * `enabled` is the whole mount rule. `surface` is required on this component, so a new
     * route cannot be added without answering the product/public question.
     */
    /*
     * P1351: ...and on a PUBLIC surface too once signed in. The header no longer carries a
     * "Start a Clarity Session" button, and the bottom nav has no /live entry, so without this
     * a signed-in user on /pricing would have no route to the core product (decisions.md
     * 2026-08-21). Logged-out public pages are unchanged: no menu.
     */
    <EventLinksMenu enabled={surface === 'product' || showUserMenu}>
    {/* P1512: the shell's top bar (Back on the left, page actions on the right). Home draws its own header. */}
    <ShellTopBarProvider enabled={showShellTopBar}>
    {/* P1388: h-dvh, not h-screen. On a phone 100vh includes the browser's address bar, so the
        "fixed-height" /live and /transcribe screens were taller than the visible area: the page
        scrolled a little, the page's own sticky header slid off the nav it covers (two menus
        showing) and the bottom Back fell below the fold. dvh is the height actually visible.
        P1835: h-dvh ALONE. Pairing it with h-screen as a fallback never worked: Tailwind emits .h-screen after .h-dvh, so the later
        rule won and the shell stayed 100vh (699px tall in a 643px viewport on a real phone). */}
    <div
      className={`${isLivePage || isChatHome ? 'h-dvh overflow-hidden' : 'min-h-screen'} bg-background text-foreground flex flex-col ${shellColumnPadding}`}
      data-shell-top-nav={signedInShell ? shellTopNav : undefined}
    >
      {/* P1539: inside the shell the strip spans the full width, above the sidebar too (it pulls left over the
          column's padding; the sidebar starts below it). */}
      <OfflineStrip className={shellFrame ? (sidebarCollapsed ? "lg:-ml-16" : "lg:-ml-[248px]") : ""} />
      {signedInShell && <AppSidebar collapsed={sidebarCollapsed} onToggle={toggleSidebar} belowStrip={offlineStripShown} />}
      {!shellFrame && !hasOwnNavigation && !chromeImmersive && (
        <SimpleNavigation compact={compact && !letterDone} logoOnly={logoOnly} publicSite={publicSiteView} />
      )}
      {/* P956: top offset grows by env(safe-area-inset-top) to clear the nav, which now
          extends over the iOS status-bar inset (viewport-fit=cover). Resolves to 4rem/5rem
          on Android/desktop where the inset is 0. */}
      <main className={`flex-1 min-h-0 ${isLivePage ? "overflow-hidden" : ""} ${isChatHome ? "flex flex-col overflow-hidden" : ""} ${topPadding} ${bottomPadding}`}>
        {/* UAT 2026-11-12: the running recording banner is the very top of the page content, above the shell's Back and the page header. */}
        {/* P1711: the call bar, in the column like the room bar (on /live too: the session screen claims it for its own column).
            Review round 19 (Codex 6): both stick at the same top, so as siblings the second drew over the first once the page
            scrolled; one sticky stack holds them (each slot's own sticky then has no room to move inside it). */}
        <div data-testid="top-bars" className={`sticky z-30 shrink-0 ${barStickyTop(barTopNav, offlineStripShown)}`}>
          {!isLivePage && !isImmersiveLetterRoute && <RoomCaptureBarSlot topNav={barTopNav} />}
          <CallBarSlot topNav={barTopNav} />
        </div>
        {showShellTopBar && <ShellTopBar />}
        {hasActiveSession && !isLivePage && !isImmersiveLetterRoute && <ActiveSessionBanner />}
        {/* P1307: mounted wherever this layout has room for a bar. On /live and /transcribe
            (own sticky header) and immersive letter screens it is not mounted here — /transcribe
            mounts its own slot, and capture pauses on the other two. */}
        <InShellContentContext.Provider value={shellFrame}>{children}</InShellContentContext.Provider>
      </main>
      {/* P1016: /terms is a focus surface shown to a stranger before a meeting, with a
          fixed bottom action bar. The footer's site links compete with the single
          action and sat underneath that bar; dropping it removes both problems. */}
      {!isLivePage && !isImmersiveLetterRoute && !logoOnly && !isMeetingTermsPage && !isReadyPage && !isCanvasPage && !authPending && (
        showSiteFooter
          ? <ClarityFooter />
          : (!showUserMenu || publicSiteView) && !isChatHome && <LegalFooter />
      )}
      {/* P113: Mobile bottom nav for logged-in users */}
      {!logoOnly && !publicSiteView && <BottomNav />}
      <Toaster />
    </div>
    </ShellTopBarProvider>
    </EventLinksMenu>
  );
}
