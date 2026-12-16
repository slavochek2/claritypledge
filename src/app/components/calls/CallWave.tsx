/**
 * @file CallWave.tsx
 * @description P1853: the small gray moving wave in the shrunk corner of the call's labels, in place of a dot. It says that
 * something runs, transcription or recording; it moves by itself and shows no level. Reduced motion: the bars stand still.
 */
import { cn } from '@/lib/utils';
import { CALL_WAVE_BAR } from './call-wave-style';

const HEIGHTS = ['45%', '90%', '60%', '100%', '55%'];

export function CallWave({ moving, testId }: { moving: boolean; testId: string }) {
  return (
    <span aria-hidden="true" data-testid={testId} data-moving={moving} className="inline-flex h-4 shrink-0 items-center gap-[2px]">
      {HEIGHTS.map((h, i) => (
        <i
          key={i}
          className={cn(
            'block w-[2px] shrink-0 origin-center rounded-full',
            CALL_WAVE_BAR,
            moving && 'animate-[clarity-wave_1.1s_ease-in-out_infinite] motion-reduce:animate-none',
          )}
          style={{ height: h, animationDelay: `${i * 140}ms` }}
        />
      ))}
    </span>
  );
}
