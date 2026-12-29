/**
 * @file home-redirect.tsx
 * @description P1512: where "/" sends people, and the guard for the chat routes.
 *
 * "/" (and the installed app's start_url) lands a SIGNED-IN person on Chats (P1801; it was the feed from P1545) and
 * everyone else on the feed (P1392). One landing place for everyone signed in, whatever their activity: an empty
 * Chats screen offers its own way on (ChatsEmptyState), so no rule sends people with no chats elsewhere. The decision waits for the auth session to restore: before it does, a signed-in
 * person looks signed out, and redirecting then would drop them on the feed on every cold start.
 *
 * "/chats" is signed-in only (it was "/home" before P1545). A signed-out visitor who reaches it (a stale bookmark, a shared
 * link) is sent to the feed. Both ask useHomeReadiness, the same answer the chat provider uses.
 */
import { Trans } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ClarityPageLoader } from "@/components/ui/clarity-loader";
import { CHATS_PATH } from "@/app/components/layout/app-shell/shell-nav";
import { useHomeReadiness } from "./home-readiness";

/** The profile could not be read (or took too long): say so, and let the person try again. */
function HomeProfileError({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" data-page-stuck className="mx-auto flex max-w-md flex-col items-center gap-4 px-6 py-24 text-center">
      <p className="text-base text-foreground"><Trans>We could not load your account. Check your connection and try again.</Trans></p>
      <Button className="min-h-10 rounded-lg" onClick={onRetry}>
        <Trans>Try again</Trans>
      </Button>
      <Link to="/feed" className="text-sm text-blue-700 underline underline-offset-2">
        <Trans>Go to the feed</Trans>
      </Link>
    </div>
  );
}

/** P1392: "/" is the feed for everyone signed out; P1801: Chats once signed in. */
export function HomeRedirect() {
  const location = useLocation();
  const { state, retry } = useHomeReadiness();
  // Pledge-invite (?referrer=) and ?login= links still go through the landing, which owns
  // those redirects and the landing_page_viewed referrer event (review finding, P1392).
  const params = new URLSearchParams(location.search);
  if (params.has("referrer") || params.has("login")) {
    return <Navigate to={`/builders${location.search}${location.hash}`} replace />;
  }
  if (state === "pending") return <ClarityPageLoader />;
  if (state === "profile-error") return <HomeProfileError onRetry={retry} />;
  if (state === "signed-in") {
    return <Navigate to={`${CHATS_PATH}${location.search}${location.hash}`} replace />;
  }
  return <Navigate to={`/feed${location.search}${location.hash}`} replace />;
}

/** Guards the signed-in home: children for a signed-in person, the feed for everyone else. */
export function HomeRoute({ children }: { children: ReactNode }) {
  const { state, retry } = useHomeReadiness();
  if (state === "pending") return <ClarityPageLoader />;
  if (state === "profile-error") return <HomeProfileError onRetry={retry} />;
  if (state === "signed-out") return <Navigate to="/feed" replace />;
  return <>{children}</>;
}

/**
 * P1545: /home and /home/c/:id[/t/:id] moved to /chats when Home became the feed. The rest of the path,
 * the query and the hash ride along, so an old shared link or notification still opens the same chat.
 */
export function HomeLegacyRedirect() {
  const location = useLocation();
  const rest = location.pathname.replace(/^\/home/, "");
  return <Navigate to={`/chats${rest}${location.search}${location.hash}`} replace />;
}
