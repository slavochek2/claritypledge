/**
 * @file call-top-buttons.tsx
 * @description The call screen's top-left pills (Minimise, Pop out) and the "{name} is transcribing" line with its Join
 * button. Split from CallScreen.tsx (quality ratchet, P1825) so the meeting call's one-row top bar shares them.
 */
import { ChevronDown, PictureInPicture2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LIVE_SESSION_JOIN, TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { LiveSessionText } from '@/app/components/session/LiveSessionText';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { openFloatingWindow, useFloatingWindowAvailable } from './floating-window-store';

export function LiveLine({ name, onJoin, starting = false }: { name: string; onJoin: (() => void) | undefined; starting?: boolean }) {
  return (
    <div className="mt-1 flex min-h-11 items-center justify-center gap-2 text-xs text-white/80" data-testid="call-live-session">
      <LiveSessionText name={name} />
      {onJoin && (
        <Button type="button" onClick={starting ? undefined : (e) => { e.currentTarget.focus(); onJoin(); }} aria-busy={starting || undefined} aria-disabled={starting || undefined} className="min-h-11 shrink-0 rounded-full px-4 aria-disabled:pointer-events-none aria-disabled:opacity-70">
          {starting ? TRANSCRIBE_STARTING : LIVE_SESSION_JOIN}
        </Button>
      )}
    </div>
  );
}

/** The top-left pills (Minimise, Pop out): one look, so the two cannot drift apart. */
const TOP_PILL = 'pointer-events-auto flex h-10 min-w-10 shrink-0 items-center justify-center gap-1 rounded-full bg-white/15 px-2 text-xs font-semibold text-white shadow backdrop-blur hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:pr-3';

/** P1809 D11: `onClick` null (a guest's call): no way out of the call screen, so no button. */
export function MinimiseButton({ onClick }: { onClick: (() => void) | null }) {
  if (!onClick) return null;
  return (
    <button
      type="button"
      data-testid="call-minimise"
      aria-label={CALL_SCREEN_COPY.minimise}
      title={CALL_SCREEN_COPY.minimise}
      onClick={onClick}
      className={TOP_PILL}
    >
      {/* P1725 UAT 3: no larger than the pill's Clarify (40px, text-xs; the 40px touch-target floor). */}
      <ChevronDown className="h-4 w-4" aria-hidden="true" />
      <span className="hidden sm:inline">{CALL_SCREEN_COPY.minimise}</span>
    </button>
  );
}

/** P1796: opens the floating call window; shown only once the window's code is loaded in a browser that offers it. */
export function PopOutButton() {
  const available = useFloatingWindowAvailable();
  if (!available) return null;
  return (
    <button
      type="button"
      data-testid="call-pop-out"
      aria-label={CALL_SCREEN_COPY.popOut}
      title={CALL_SCREEN_COPY.popOut}
      onClick={openFloatingWindow}
      className={TOP_PILL}
    >
      <PictureInPicture2 className="h-4 w-4" aria-hidden="true" />
      <span className="hidden sm:inline">{CALL_SCREEN_COPY.popOut}</span>
    </button>
  );
}
