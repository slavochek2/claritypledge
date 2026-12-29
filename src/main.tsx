import "@/lib/old-browser-methods"; // first: everything below may use what it adds
import React, { useLayoutEffect } from "react";
import * as ReactDOM from "react-dom";
import { createRoot } from "react-dom/client";
import * as Sentry from "@sentry/react";
import "@/lib/mixpanel"; // Initialize Mixpanel + fire test event
import { startEngagementTracking } from "@/lib/engagement";
import { startAppOpenTracking } from "@/lib/app-open";
import {
  sentryBeforeSend,
  sentryBeforeBreadcrumb,
  sentryBeforeSendTransaction,
  IGNORED_ERROR_PATTERNS,
} from "@/lib/sentry-filters";
import { shouldStartReplay } from "@/lib/sentry-replay-guard";
import { readSentryRelease } from "@/lib/sentry-release";
import { installNavTrace } from "@/lib/nav-trace";
import { stampHistoryBoot } from "@/app/hooks/use-go-back";
import { retryPendingOfflineClear } from "@/lib/offline-read-cache";
import { captureFirstAddress } from "@/lib/app-link-rules";
import { removeInstalledLaunchParam } from "@/lib/installed-launch";
import { installGoogleReturn } from "@/lib/google-return";
import { startLanguage } from './i18n/language-store';
import App from "./App";

// P1738 Solution 11: the address the browser first opened, before any of the site's own forwarding.
// P1587: index.html already removed the installed app's launch parameter; this is the safety net, run before the
// first address is captured.
removeInstalledLaunchParam();
captureFirstAddress();
import { ensureHomepageCanonical } from "@/app/components/seo-head";
import "./index.css";

// Initialize Sentry for error tracking (production only)
// P1587: written this way so the bundler cannot drop the block below. The DSN is still baked in at build time. As a plain
// constant, a build without one (every preview and local build) removed this code, so its size check measured about 48 KB
// less than production ships, and a build that passed everywhere else failed on production. Without a DSN it does nothing.
const sentryDsn = [import.meta.env.VITE_SENTRY_DSN].find(Boolean);

if (sentryDsn && import.meta.env.PROD) {
  Sentry.init({
    dsn: sentryDsn,
    environment: import.meta.env.MODE,
    // P1870: from index.html, not from the JS files, so a deploy that changes no app code renames no file.
    release: readSentryRelease(),

    // Privacy: Do NOT send PII without explicit user consent
    sendDefaultPii: false,

    // Filter out noise from browser/extension issues we can't fix.
    // The pattern list lives in lib/sentry-filters so it can be unit-tested;
    // see IGNORED_ERROR_PATTERNS there for the per-pattern rationale.
    ignoreErrors: IGNORED_ERROR_PATTERNS,

    // Sentry allows exactly one beforeSend, so the filters are composed in
    // lib/sentry-filters. Covers P882 (frame-based SW-registration noise that
    // ignoreErrors can't match) and P990 (network blips re-thrown by service
    // call sites, dropped by error TYPE rather than message shape).
    beforeSend: sentryBeforeSend,
    // P1304: the room code in /live and /transcribe URLs is a join capability.
    // beforeSend redacts it from error events; breadcrumbs and page-load
    // transactions reach Sentry through these two hooks instead.
    beforeBreadcrumb: sentryBeforeBreadcrumb,
    beforeSendTransaction: sentryBeforeSendTransaction,

    // Performance monitoring
    integrations: [
      Sentry.browserTracingIntegration(),
    ],

    // Performance Monitoring - sample rate for production
    tracesSampleRate: 0.1, // 10% of transactions

    // Session Replay - reduced sampling, only on errors
    replaysSessionSampleRate: 0, // Disabled for privacy - only capture on errors
    replaysOnErrorSampleRate: 1.0, // 100% of sessions with errors (masked)
  });
  // P1515: no Replay on a canvas load that carries its link token (`?k=`): the on-error buffer would
  // upload the raw URL. Decided here, at startup (src/lib/sentry-replay-guard.ts).
  // P1587: Replay is added once the app has opened, from its own file, instead of riding in the main file
  // (about 40 KB compressed). An error in the first moment of an opening is still reported, without a replay.
  if (shouldStartReplay(window.location.pathname, window.location.search, window.location.hash, (window as { __canvasLinkTokenLoad?: boolean }).__canvasLinkTokenLoad === true)) {
    // After the page has loaded and gone quiet, so it never competes with the opening's own downloads.
    const addReplay = () => import("@/lib/sentry-replay-lazy").then((m) => m.addSentryReplay(), () => { /* no replay this session */ });
    const whenIdle = () => ("requestIdleCallback" in window ? window.requestIdleCallback(() => void addReplay(), { timeout: 5000 }) : setTimeout(addReplay, 2000));
    if (document.readyState === "complete") whenIdle();
    else window.addEventListener("load", whenIdle, { once: true });
  }
}

// Make React and ReactDOM globally available immediately (not in useEffect)
window.React = React;
window.ReactDOM = ReactDOM;

// eslint-disable-next-line react-refresh/only-export-components
function Main() {
  // P1765: a page the build filled in marks #root data-filled so the loader stays above its text.
  // The first commit is the app's own first paint (the Suspense fallback included), so the mark goes.
  useLayoutEffect(() => {
    document.getElementById("root")?.removeAttribute("data-filled");
  }, []);
  return (
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

// P1197: opt-in navigation trace (`?navtrace=1`). Must run BEFORE createRoot —
// the unexplained redirect to /feed fires within the first seconds of boot, so a
// trace installed after the app mounts arrives too late to record its origin.
// No-ops and patches nothing when the flag is absent.
installNavTrace();
// P1669: visible-time heartbeat so a reader's visit has a length in Mixpanel (production only).
startEngagementTracking();
// P1848: how long this open took to show content, and what it waited for (production only).
startAppOpenTracking();

// P1913: Back after a Google sign-in skips Google's pages, also when the browser restores this page from memory.
installGoogleReturn();

// P1364: record, before the router mounts, whether this tab held a page before the app's
// first entry — the only moment `history.length` means that (see use-go-back.ts).
stampHistoryBoot();

// P1369: a sign-out whose offline-cache clear failed left the cache blocked (nothing is read from
// it); finish that clear now. Fire-and-forget: the block holds until it succeeds.
void retryPendingOfflineClear();

// P1705: dev server only. Shows whether shared TEST serves this branch's edge functions; the module
// and its marker string are absent from a production build. Opt-in: set VITE_SHOW_FUNCTIONS_BANNER=1.
if (import.meta.env.DEV && import.meta.env.VITE_SHOW_FUNCTIONS_BANNER === "1") {
  void import("./dev/test-functions-banner").then((m) => m.mountFunctionsBanner());
}

// P1764: index.html ships no canonical; add the homepage one before the first render.
ensureHomepageCanonical();

const root = createRoot(document.getElementById("root") as HTMLElement);
// P1945: in English this renders at once. In another language the first frame waits for its catalog, at most 3 seconds.
const languageReady = startLanguage();
if (languageReady) void languageReady.then(() => root.render(<Main />));
else root.render(<Main />);

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals
