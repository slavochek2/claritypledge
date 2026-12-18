/**
 * @file PictureRoom.tsx
 * @description P1857 D60: the room a person's picture has on a desktop, and the picture's own box in it (picture-fit.ts).
 */
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { fittedBox, useRoom } from './picture-fit';

/** The room a picture has on a desktop; `children` draws the picture's box with the size it gets (undefined: it fills it).
 *  `corner`: your own small picture keeps to the corner it stands in. */
export function PictureRoom({ ratio, corner = false, children }: { ratio: number | null; corner?: boolean; children: (box: { width: number; height: number } | undefined) => ReactNode }) {
  const [ref, room] = useRoom<HTMLDivElement>();
  return (
    <div ref={ref} data-testid="picture-room" className={cn('flex h-full w-full min-w-0', corner ? 'items-end justify-end' : 'items-center justify-center')}>
      {children(fittedBox(room, ratio) ?? undefined)}
    </div>
  );
}
