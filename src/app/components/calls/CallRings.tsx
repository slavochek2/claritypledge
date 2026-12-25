/**
 * @file CallRings.tsx
 * @description P1918: three thin rings around a ringing person's picture, slowly fading in and out. They are centred on
 * the picture (the parent must be `relative`), sized from it (1.3, 1.65 and 2 times its diameter), drawn behind what
 * follows (the nearest ancestor with `isolate` keeps them above the screen's ground), take no room and no presses, and
 * are not drawn on a screen 500 px high or less. With reduced motion they stand still (index.css, `.call-ring`).
 */
import { cn } from '@/lib/utils';

const RINGS = [
  { size: 'h-[130%] w-[130%]', delay: '0s' },
  { size: 'h-[165%] w-[165%]', delay: '0.3s' },
  { size: 'h-[200%] w-[200%]', delay: '0.6s' },
] as const;

export function CallRings({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" data-testid="call-rings" className={cn('pointer-events-none absolute inset-0 -z-10 [@media(max-height:500px)]:hidden', className)}>
      {RINGS.map((r) => (
        <span
          key={r.delay}
          className={cn('call-ring absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-blue-300', r.size)}
          style={{ animationDelay: r.delay }}
        />
      ))}
    </span>
  );
}
