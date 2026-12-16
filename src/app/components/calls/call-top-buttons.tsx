/**
 * @file call-top-buttons.tsx
 * @description The "{name} is transcribing" line with its Join button, in the call's top bar.
 */
import { Button } from '@/components/ui/button';
import { DARK_OUTLINE } from './room/room-style';
import { LIVE_SESSION_JOIN, TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { cn } from '@/lib/utils';
import { LiveSessionText } from '@/app/components/session/LiveSessionText';

/** `quiet`: your own round is open and has the one filled button (D19). */
export function LiveLine({ name, onJoin, starting = false, quiet = false }: { name: string; onJoin: (() => void) | undefined; starting?: boolean; quiet?: boolean }) {
  return (
    <div className="mt-1 flex min-h-11 items-center justify-center gap-2 text-xs text-white/80" data-testid="call-live-session" data-call-question={onJoin && !quiet ? '' : undefined}>
      <LiveSessionText name={name} />
      {onJoin && (
        <Button type="button" onClick={starting ? undefined : (e) => { e.currentTarget.focus(); onJoin(); }} aria-busy={starting || undefined} aria-disabled={starting || undefined} className={cn('min-h-11 shrink-0 rounded-full px-4 aria-disabled:pointer-events-none aria-disabled:opacity-70', quiet && DARK_OUTLINE)}>
          {starting ? TRANSCRIBE_STARTING : LIVE_SESSION_JOIN}
        </Button>
      )}
    </div>
  );
}
