/**
 * @file chunk-error-boundary.tsx
 * @description The error boundary every lazy route sits in (moved out of App.tsx unchanged; App.tsx is over its size
 * limit). A failed code-split import after a deploy shows "New version available"; offline it shows the
 * needs-connection body; any other error is re-thrown to the parent boundary with its stack intact.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { Component, useEffect, useState, type ReactNode } from "react";
import { ClarityPageLoader } from "@/components/ui/clarity-loader";
import { isChunkErrorMessage } from "@/lib/chunk-error";
import { NeedsConnection } from "@/app/components/offline/needs-connection";
import { isAppServerReachable } from "@/lib/reachability";

// Error boundary for chunk loading failures (after deployments, users with stale cache)

interface ChunkErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
}

export class ChunkErrorBoundary extends Component<{ children: ReactNode }, ChunkErrorBoundaryState> {
  state: ChunkErrorBoundaryState = { hasError: false, isChunkError: false };
  private originalError: Error | null = null;

  static getDerivedStateFromError(error: Error): ChunkErrorBoundaryState {
    // Detect chunk loading errors (happen after deployments with stale cache).
    // Message list lives in lib/chunk-error so it can be unit-tested.
    return { hasError: true, isChunkError: isChunkErrorMessage(error.message) };
  }

  componentDidCatch(error: Error) {
    // Store original error for re-throwing to preserve stack trace for Sentry
    this.originalError = error;
  }

  render() {
    if (this.state.hasError && this.state.isChunkError) {
      return <ChunkErrorFallback />;
    }
    // Re-throw original error to parent boundary, preserving stack trace for Sentry
    if (this.state.hasError && this.originalError) {
      throw this.originalError;
    }
    return this.props.children;
  }
}

/**
 * P1369: a failed code-split import has two causes, and they need opposite answers.
 * A stale deploy (server reachable, the old chunk is gone) → "New version available", reload.
 * No connection (a page whose code was never downloaded, opened offline) → the needs-connection
 * body; "Refresh" would only loop offline, which is exactly what the offline invariant forbids.
 */
export function ChunkErrorFallback() {
  const [reachable, setReachable] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void isAppServerReachable().then((ok) => {
      if (!cancelled) setReachable(ok);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  if (reachable === null) return <ClarityPageLoader />;
  if (!reachable) return <NeedsConnection confirmedOffline />;
  return <StaleChunkPrompt />;
}

export function StaleChunkPrompt() {
  useLanguage();
  const isDev = import.meta.env.DEV;
  return (
    <div className="min-h-[50vh] flex flex-col items-center justify-center px-4 text-center">
      <h2 className="text-xl font-semibold text-gray-900 mb-2">
        {isDev ? t`Module load failed` : t`New version available`}
      </h2>
      <p className="text-gray-600 mb-4">
        {isDev
          ? t`A dynamic import failed — check your dev server terminal for errors.`
          : t`Please refresh to get the latest version.`}
      </p>
      <button
        onClick={() => window.location.reload()}
        className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors"
      >
        <Trans>Refresh Page</Trans>
      </button>
    </div>
  );
}
