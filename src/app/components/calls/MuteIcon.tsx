/**
 * @file MuteIcon.tsx
 * @description P1799 (founder 2026-12-10, as Google Meet's moving dots): the Mute button's icon. While this person speaks
 * and is not muted, three dots under the microphone move, so they can see their voice is going out. The call's own
 * "is speaking" signal drives it, so it costs no second microphone reader.
 */
import { Mic, MicOff } from 'lucide-react';

const DOT = 'h-1 w-1 rounded-full bg-current animate-bounce motion-reduce:animate-none';

export function MuteIcon({ muted, speaking, className }: { muted: boolean; speaking: boolean; className: string }) {
  if (muted) return <MicOff className={className} />;
  return (
    <span className="relative flex">
      <Mic className={className} />
      {speaking && (
        <span aria-hidden="true" data-testid="call-mute-speaking" className="absolute -bottom-2.5 left-1/2 flex -translate-x-1/2 gap-0.5">
          <span className={DOT} />
          <span className={`${DOT} [animation-delay:150ms]`} />
          <span className={`${DOT} [animation-delay:300ms]`} />
        </span>
      )}
    </span>
  );
}
