/**
 * @file CallWave.tsx
 * @description P1853: the call's gray moving wave, in place of a dot, beside "Recording" and in the shrunk corner of the call's labels.
 * It moves by itself and shows no level: a recording has none to show, and a muted person's recording is silent. The bars
 * have the size and count of the transcription label's level meter, so the two rows of Call activity read as one.
 * Reduced motion: the bars stand still.
 */
import { cn } from '@/lib/utils';
import { CALL_WAVE_BAR } from './call-wave-style';

const HEIGHTS = ['45%', '90%', '60%', '100%', '55%', '80%', '40%', '70%', '95%', '50%', '85%', '60%', '100%', '45%'];
/** As the level meter: on a phone only the last eight bars show. */
const PHONE_BARS = 8;
const SMALL_BARS = 5;

export function CallWave({ small = false, moving = true, testId }: { small?: boolean; moving?: boolean; testId: string }) {
  const heights = small ? HEIGHTS.slice(0, SMALL_BARS) : HEIGHTS;
  return (
    <span aria-hidden="true" data-testid={testId} data-moving={moving} className="inline-flex h-4 shrink-0 items-center gap-[2px]">
      {heights.map((h, i) => (
        <i
          key={i}
          className={cn(
            'block w-[2px] shrink-0 origin-center rounded-full',
            CALL_WAVE_BAR,
            moving && 'animate-[clarity-wave_1.1s_ease-in-out_infinite] motion-reduce:animate-none',
            !small && i < heights.length - PHONE_BARS && 'max-sm:hidden',
          )}
          style={{ height: h, animationDelay: `${i * 140}ms` }}
        />
      ))}
    </span>
  );
}
