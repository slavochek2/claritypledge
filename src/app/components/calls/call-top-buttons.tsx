/**
 * @file call-top-buttons.tsx
 * @description The "{name} is transcribing" line with its Join button, in the call's top bar.
 */
import { useLanguage } from '@/i18n/use-language';
import { Button } from '@/components/ui/button';
import { ON_DARK } from './room/room-style';
import { LIVE_SESSION_JOIN, TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { cn } from '@/lib/utils';
import { LiveSessionText } from '@/app/components/session/LiveSessionText';

export function LiveLine({ name, onJoin, starting = false }: { name: string; onJoin: (() => void) | undefined; starting?: boolean }) {
  useLanguage();
  return (
    <div className="mt-1 flex min-h-11 items-center justify-center gap-2 text-xs text-white/80" data-testid="call-live-session">
      <LiveSessionText name={name} />
      {onJoin && (
        <Button type="button" onClick={starting ? undefined : (e) => { e.currentTarget.focus(); onJoin(); }} aria-busy={starting || undefined} aria-disabled={starting || undefined} className={cn('min-h-11 shrink-0 rounded-full px-4 aria-disabled:pointer-events-none aria-disabled:opacity-70', ON_DARK)}>
          {starting ? TRANSCRIBE_STARTING : LIVE_SESSION_JOIN}
        </Button>
      )}
    </div>
  );
}
