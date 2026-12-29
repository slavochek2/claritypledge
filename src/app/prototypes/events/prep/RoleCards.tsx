/**
 * @file RoleCards.tsx
 * @description P1706 / P1725 (2026-12-02 redesign) — the printed speaker/listener lanyard card
 * (docs/events/badges/single.html) drawn on screen. Proportions come from docs/events/badges/card.css
 * (54 x 85 mm), converted to container units so it scales cleanly with width.
 * Reused verbatim on /game and on event call tiles (no third copy of the wording).
 *
 * Physical matte-black `II` strap:
 * - On /game (`showStrap = false`), card renders plain.
 * - On active/requesting call tiles (`showStrap = true`), the black `II` strap sits parked at the top edge
 *   and supports drag-down or tap via optional `onStrapDown`.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useRef, type PointerEvent } from 'react';
import { cn } from '@/lib/utils';
import { ROLE_CARDS } from './listening-game';

export type RoleCardSide = (typeof ROLE_CARDS.sides)[number];
export type RoleCardId = RoleCardSide['id'];

export function getRoleCardSide(id: RoleCardId): RoleCardSide {
  return ROLE_CARDS.sides[id === 'listener' ? 1 : 0];
}

/** Matte-black elastic `II` strap glyph (matches physical lanyard card). */
export function CardStrapBar({
  interactive = false,
  label,
  testId,
  onTrigger,
  direction = 'down',
  className,
}: {
  interactive?: boolean;
  label?: string;
  testId?: string;
  onTrigger?: () => void;
  direction?: 'up' | 'down';
  className?: string;
}) {
  const startY = useRef<number | null>(null);
  const dragged = useRef(false);

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (!interactive) return;
    e.stopPropagation();
    startY.current = e.clientY;
    dragged.current = false;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!interactive || startY.current === null || dragged.current) return;
    const dy = e.clientY - startY.current;
    if ((direction === 'down' && dy >= 18) || (direction === 'up' && dy <= -18)) {
      dragged.current = true;
      startY.current = null;
      onTrigger?.();
    }
  };
  const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    startY.current = null;
    e.stopPropagation();
  };

  const bars = (
    <span aria-hidden="true" className="inline-flex items-center gap-[3px]">
      <span className="h-2.5 w-[2.5px] rounded-[0.5px] bg-white/95" />
      <span className="h-2.5 w-[2.5px] rounded-[0.5px] bg-white/95" />
    </span>
  );

  if (!interactive) {
    return (
      <div
        aria-hidden="true"
        data-testid={testId}
        className={cn(
          'flex w-full items-center justify-center bg-neutral-950 shadow-sm',
          className,
        )}
      >
        {bars}
      </div>
    );
  }

  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      title={label}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onClick={(e) => {
        e.stopPropagation();
        if (dragged.current) {
          dragged.current = false;
          return;
        }
        onTrigger?.();
      }}
      className={cn(
        'flex w-full cursor-grab items-center justify-center bg-neutral-950 text-white shadow-sm transition-colors hover:bg-neutral-900 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white touch-none',
        className,
      )}
    >
      {bars}
    </button>
  );
}

export interface RoleCardProps {
  side: RoleCardSide;
  /** Show the matte-black `II` strap parked along the top edge (active/drafting call tiles). */
  showStrap?: boolean;
  /** When set, tapping or dragging the top `II` strap down invokes this callback (End / Cancel). */
  onStrapDown?: () => void;
  strapLabel?: string;
  /** Compact flow layout for narrow mobile tiles so text never clips or shrinks unreadably. */
  compact?: boolean;
  className?: string;
}

export function RoleCard({
  side,
  showStrap = false,
  onStrapDown,
  strapLabel = t`Slide strap down to end round`,
  compact = false,
  className,
}: RoleCardProps) {
  useLanguage();
  if (compact) {
    return (
      <div
        className={cn(
          'relative flex w-full flex-col justify-between overflow-hidden rounded-lg text-left text-white shadow-md',
          className,
        )}
        style={{ backgroundColor: side.color }}
        data-testid={`role-card-${side.id}`}
      >
        {showStrap && (
          <CardStrapBar
            interactive={Boolean(onStrapDown)}
            label={strapLabel}
            testId="role-card-strap"
            direction="down"
            onTrigger={onStrapDown}
            className="min-h-5 py-0.5"
          />
        )}
        <div className="px-2 pt-1.5 pb-1">
          <p className="text-[9px] font-bold leading-none tracking-wide">
            <Trans>I AM <span className="sr-only">{side.role}</span></Trans>
          </p>
          <div aria-hidden="true" className="mt-0.5 text-xs font-extrabold leading-none tracking-tight">
            {side.role}
          </div>
        </div>
        <div aria-hidden="true" className="mx-2 h-px bg-white/90" />
        <div className="px-2 pt-1 pb-1.5">
          <div className="text-[8px] font-medium uppercase leading-none tracking-[0.05em]"><Trans>Your job:</Trans></div>
          <div className="mt-0.5 space-y-0.5 text-[10px] font-semibold leading-tight">
            {side.job.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'relative aspect-[54/85] w-full overflow-hidden rounded-xl border border-transparent text-left text-white shadow-md [container-type:inline-size]',
        className,
      )}
      style={{ backgroundColor: side.color }}
      data-testid={`role-card-${side.id}`}
    >
      {showStrap && (
        <div className="absolute inset-x-0 top-0 z-10 h-[13%]">
          <CardStrapBar
            interactive={Boolean(onStrapDown)}
            label={strapLabel}
            testId="role-card-strap"
            direction="down"
            onTrigger={onStrapDown}
            className="h-full"
          />
        </div>
      )}
      <p className="absolute inset-x-[11.1%] top-[17.5%] text-[8.9cqw] font-bold leading-none tracking-wide">
        <Trans>I AM <span className="sr-only">{side.role}</span></Trans>
      </p>
      <div aria-hidden="true" className="absolute inset-x-[11.1%] top-[24.3%] whitespace-nowrap text-[18cqw] font-extrabold leading-none tracking-tight">{side.role}</div>
      <div aria-hidden="true" className="absolute inset-x-[11.1%] top-[43.4%] h-[0.75cqw] min-h-px bg-white" />
      <div className="absolute inset-x-[11.1%] top-[49.2%] text-[6.85cqw] font-medium uppercase leading-none tracking-[0.05em]"><Trans>Your job:</Trans></div>
      <div className="absolute inset-x-[11.1%] top-[56.3%] space-y-[6.5cqw] text-[8.6cqw] font-semibold leading-[1.31]">
        {side.job.map((line) => <p key={line}>{line}</p>)}
      </div>
    </div>
  );
}

export function RoleCards() {
  useLanguage();
  return (
    <figure className="space-y-3" data-testid="role-cards">
      <div className="flex flex-wrap justify-center gap-4">
        {ROLE_CARDS.sides.map((side) => (
          <div key={side.id} role="group" aria-label={side.label} className="flex w-[13rem] flex-col-reverse gap-1.5">
            <RoleCard side={side} />
            <p aria-hidden="true" className="text-center text-sm text-muted-foreground">{side.label}</p>
          </div>
        ))}
      </div>
      <figcaption className="text-base leading-relaxed text-foreground">{ROLE_CARDS.caption}</figcaption>
    </figure>
  );
}
