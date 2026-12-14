/**
 * @file needs-connection.tsx
 * @description P1369: the page body for "this can't be shown offline" — a page never visited
 * (nothing cached), a live multi-person page (/meet, /ready: no stale presence), or a page whose
 * code was never downloaded. Headline, one line, "Try again", "Go to home".
 *
 * Mounting it reports `needs-connection` to the offline strip, so the strip reads "Offline". When the server is
 * known to answer, it is not offline (P1848): it says the wait is long instead, and reports nothing.
 * Copy — UI Contract, [FOUNDER DECISION: copy — PROPOSED].
 */
import { Link } from 'react-router-dom';
import { WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useOfflinePageReport, useSayOffline } from '@/app/contexts/offline-status-context';

/** [FOUNDER DECISION 2026-09-30] one title and line for every page with nothing stored. */
export const NEEDS_CONNECTION_DEFAULT_TITLE = "You're offline";
/** P1848: the server answers, this page's data does not. The page loader's own words (clarity-loader.tsx). */
export const NEEDS_CONNECTION_SLOW_TITLE = 'This is taking longer than usual.';
export const NEEDS_CONNECTION_LINE = "This page hasn't been saved yet.";

interface NeedsConnectionProps {
  title?: string;
  /** "Try again". Defaults to a full reload, which also re-fetches the page's code. */
  onRetry?: () => void;
  /** The caller checked the connection itself and it is down: say so whatever else is known. */
  confirmedOffline?: boolean;
}

export function NeedsConnection({ title, onRetry, confirmedOffline = false }: NeedsConnectionProps) {
  const sayOffline = useSayOffline() || confirmedOffline;
  useOfflinePageReport(sayOffline ? { kind: 'needs-connection' } : null);
  const heading = title ?? (sayOffline ? NEEDS_CONNECTION_DEFAULT_TITLE : NEEDS_CONNECTION_SLOW_TITLE);
  return (
    <div data-testid="needs-connection" data-offline={sayOffline ? '' : undefined} className="max-w-md mx-auto px-4 py-16 text-center">
      {sayOffline && <WifiOff aria-hidden="true" className="h-6 w-6 mx-auto mb-3 text-slate-400" />}
      <h1 className="text-base font-semibold text-slate-900">{heading}</h1>
      {sayOffline && <p className="mt-1 text-sm text-slate-600">{NEEDS_CONNECTION_LINE}</p>}
      <div className="mt-6 flex flex-col items-center gap-3">
        {/* Blue, like every action (design system); a pill outline to match the page's sibling
            secondary control ("Go back"), since Try again is not a primary commit. */}
        <Button
          type="button"
          variant="outline"
          className="h-10 px-5 rounded-full border-blue-200 text-blue-600 hover:bg-blue-50 hover:text-blue-700"
          onClick={onRetry ?? (() => window.location.reload())}
        >
          Try again
        </Button>
        <Link
          to="/"
          className="inline-flex h-10 items-center px-3 text-sm font-medium text-blue-600 hover:underline underline-offset-4"
        >
          Go to home
        </Link>
      </div>
    </div>
  );
}
