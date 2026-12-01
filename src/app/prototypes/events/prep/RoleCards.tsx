/**
 * @file RoleCards.tsx
 * @description P1706 / P1725 — the printed speaker/listener lanyard card (docs/events/badges/, decisions.md
 * "The role card says I am speaker") drawn on screen. Proportions and positions come from
 * docs/events/badges/card.css (54 x 85 mm), converted to container units so it scales with width.
 * Reused verbatim on /game and on event call tiles (no second copy of the wording).
 */
import { Pause } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ROLE_CARDS } from './listening-game';

export type RoleCardSide = (typeof ROLE_CARDS.sides)[number];
export type RoleCardId = RoleCardSide['id'];

export function getRoleCardSide(id: RoleCardId): RoleCardSide {
  return ROLE_CARDS.sides[id === 'listener' ? 1 : 0];
}

export interface RoleCardProps {
  side: RoleCardSide;
  /** P1725: when true, the pause band slides down to cover "Your job:" and the instructions. */
  paused?: boolean;
  /** Label drawn on the pause band when paused. */
  pausedLabel?: string;
  /** Show the thin parked pause band at the top edge while active (call tiles). */
  showPauseBand?: boolean;
  /** Compact flow layout for narrow mobile call tiles (320/375px) so text never clips or shrinks unreadably. */
  compact?: boolean;
  className?: string;
}

export function RoleCard({
  side,
  paused = false,
  pausedLabel = 'Paused',
  showPauseBand = false,
  compact = false,
  className,
}: RoleCardProps) {
  if (compact) {
    return (
      <div
        className={cn(
          'relative flex w-full flex-col justify-between overflow-hidden rounded-lg text-left text-white shadow-md',
          className,
        )}
        style={{ backgroundColor: side.color }}
        data-testid={`role-card-${side.id}`}
        data-paused={paused ? 'true' : 'false'}
      >
        {showPauseBand && !paused && (
          <div aria-hidden="true" className="h-1.5 w-full bg-neutral-900/80" data-testid="role-card-pause-parked" />
        )}
        <div className="px-2.5 pt-2 pb-1.5">
          <p className="text-[10px] font-bold leading-none tracking-wide">
            I AM <span className="sr-only">{side.role}</span>
          </p>
          <div aria-hidden="true" className="mt-0.5 text-sm font-extrabold leading-none tracking-tight">
            {side.role}
          </div>
        </div>
        <div aria-hidden="true" className="mx-2.5 h-px bg-white/90" />
        <div className="relative px-2.5 pt-1.5 pb-2">
          <div className={paused ? 'invisible' : undefined}>
            <div className="text-[9px] font-medium uppercase leading-none tracking-[0.05em]">Your job:</div>
            <div className="mt-1 space-y-0.5 text-[11px] font-semibold leading-snug">
              {side.job.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </div>
          {paused && (
            <div
              data-testid="role-card-pause-band"
              className="absolute inset-0 flex items-center justify-center gap-1.5 bg-neutral-900 px-2 text-xs font-semibold tracking-wide text-white"
            >
              <Pause className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{pausedLabel}</span>
            </div>
          )}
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
      data-paused={paused ? 'true' : 'false'}
    >
      {showPauseBand && !paused && (
        <div
          aria-hidden="true"
          data-testid="role-card-pause-parked"
          className="absolute inset-x-0 top-0 h-[10%] bg-neutral-900/80"
        />
      )}
      <p className="absolute inset-x-[11.1%] top-[16.5%] text-[8.9cqw] font-bold leading-none tracking-wide">
        I AM <span className="sr-only">{side.role}</span>
      </p>
      <div aria-hidden="true" className="absolute inset-x-[11.1%] top-[23.3%] whitespace-nowrap text-[18cqw] font-extrabold leading-none tracking-tight">{side.role}</div>
      <div aria-hidden="true" className="absolute inset-x-[11.1%] top-[42.4%] h-[0.75cqw] min-h-px bg-white" />
      <div className={cn('absolute inset-x-[11.1%] top-[48.2%] text-[6.85cqw] font-medium uppercase leading-none tracking-[0.05em]', paused && 'invisible')}>Your job:</div>
      <div className={cn('absolute inset-x-[11.1%] top-[55.3%] space-y-[6.5cqw] text-[8.6cqw] font-semibold leading-[1.31]', paused && 'invisible')}>
        {side.job.map((line) => <p key={line}>{line}</p>)}
      </div>
      {paused && (
        <div
          data-testid="role-card-pause-band"
          className="absolute inset-x-0 top-[44%] bottom-0 flex items-center justify-center gap-[4cqw] bg-neutral-900 px-[8cqw] text-center text-[10cqw] font-bold tracking-wide text-white"
        >
          <Pause className="h-[11cqw] w-[11cqw] shrink-0" aria-hidden="true" />
          <span>{pausedLabel}</span>
        </div>
      )}
    </div>
  );
}

export function RoleCards() {
  return (
    <figure className="space-y-3" data-testid="role-cards">
      {/* Card width in rem, not a share of the screen: the cqw text inside then follows the reader's font-size
          setting, and on a narrow phone the cards stack instead of shrinking to ~12px text. */}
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
