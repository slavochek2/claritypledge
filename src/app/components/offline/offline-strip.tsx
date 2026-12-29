/**
 * @file offline-strip.tsx
 * @description P1369 (prototype variant C): the one offline indicator — a thin dark system strip
 * at the very top of the page, above the nav. Replaces the yellow OfflineBanner (P511), which
 * broke the design system and stacked as a second heavy bar under a session bar.
 *
 * It says what the page reported (offline-status-context.tsx):
 *   - "Offline · saved copy from {age}" ("Offline · saved copy" under a minute) when the page rendered cached data;
 *   - "Offline" when the page needs a connection, or the connection is simply down;
 *   - "Saved copy · updating…" when the network is slow, not down (P1337). P1870: this one has no icon, so nothing
 *     in the strip suggests the connection is down. [FOUNDER DECISION, P1870: no icon on the slow state.]
 *
 * Layout: in flow and sticky at the top, carrying the iOS status-bar inset itself. The layout
 * moves its fixed nav down by the strip's height while it shows (useOfflineStripShown).
 */
import { useLanguage } from '@/i18n/use-language';
import { WifiOff } from 'lucide-react';
import { STRIP_SLOW_TEXT, useOfflineStripText } from '@/app/contexts/offline-status-context';
import { useOfflineStripEpisode } from './offline-strip-episodes';

/** `className` lets the signed-in shell pull the strip left over the sidebar's column (P1539). */
export function OfflineStrip({ className = '' }: { className?: string }) {
  useLanguage();
  const text = useOfflineStripText();
  useOfflineStripEpisode(text); // P1677: one analytics event per episode
  if (!text) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-strip"
      className={`sticky top-0 z-[60] bg-slate-800 text-white pt-[env(safe-area-inset-top)] ${className}`}
    >
      <div className="h-7 px-4 flex items-center justify-center gap-1.5 text-xs font-medium">
        {/* i18n-ignore: the same message on both sides, in one language */}
        {text !== STRIP_SLOW_TEXT && <WifiOff aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-300" />}
        <span className="truncate">{text}</span>
      </div>
    </div>
  );
}
