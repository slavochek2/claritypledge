/**
 * @file RoundBadgeOutcome.tsx
 * @description P1778 (UAT 1): under the 10/10 result, why no badge was earned (the server's reason code, never worked out
 * here), and for the Listener the one control that opens the understanding point so they can agree on the spot.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { useEffect, useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { pointsService } from '@/app/data/points-service';
import type { RoundBadge } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { ListeningRoundPointCard } from './ListeningRoundPointCard';
import { gated } from './listening-round-point-read';

/**
 * The point's words for the control's line: one read, from a visible tab, dropped when the control goes away.
 * `undefined` while reading; `null` when the point cannot be read (the card inside would fail the same way).
 */
function usePointStatement(pointId: string): string | null | undefined {
  const [read, setRead] = useState<{ id: string; text: string | null } | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    gated(ctrl.signal, () => pointsService.getPoint(pointId).catch(() => null)).then(
      (point) => setRead({ id: pointId, text: point?.statement || null }),
      () => undefined,
    );
    return () => ctrl.abort();
  }, [pointId]);
  return read?.id === pointId ? read.text : undefined;
}

/** Opens the one understanding point with its position buttons; saving agree at 10/10 earns the badge on the server. */
function AgreeControl({ pointId, viewerId, onPositionSaved }: { pointId: string; viewerId: string; onPositionSaved: () => void }) {
  useLanguage();
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const text = usePointStatement(pointId);
  // Unreadable: no control with no words on it. The reason line above still says why there is no badge.
  if (text === null) return null;
  if (text === undefined) return <Skeleton data-testid="listening-badge-agree-loading" className="mt-2 h-10 w-full rounded-lg" />;
  return (
    <div className="mt-2 w-full text-left" data-testid="listening-badge-agree">
      <button
        type="button"
        data-testid="listening-badge-agree-open"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-10 w-full items-center rounded-lg border border-blue-300 bg-white px-3 text-left text-sm shadow-sm hover:bg-blue-50"
      >
        <span className="mr-1.5 shrink-0 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-700"><Trans>point</Trans></span>
        <span className="min-w-0 flex-1 truncate text-foreground">{text}</span>
        <ChevronDown className={cn('ml-1 h-4 w-4 shrink-0 text-muted-foreground', open && 'rotate-180')} aria-hidden="true" />
      </button>
      <div id={bodyId} className={open ? 'mt-2' : 'hidden'}>
        {open && (
          <ListeningRoundPointCard pointId={pointId} viewerId={viewerId} ownerId={null} fallbackText={text} onPositionSaved={onPositionSaved} />
        )}
      </div>
    </div>
  );
}

export function RoundBadgeOutcome({ badge, isListener, listenerName, viewerId, onPositionSaved }: {
  badge: RoundBadge | null;
  isListener: boolean;
  listenerName: string;
  viewerId: string;
  onPositionSaved: () => void;
}) {
  useLanguage();
  if (!badge || badge.earned) return null;
  const { reason } = badge;
  if (reason !== 'no_position' && reason !== 'disagrees' && reason !== 'already_earned') return null;
  const line = isListener ? LISTENING_GAME_UI.badgeReasonForListener[reason] : LISTENING_GAME_UI.badgeReasonForSpeaker[reason](listenerName);
  const canAgree = isListener && reason !== 'already_earned' && badge.pointId !== null;
  return (
    <div className="flex flex-col items-center px-4 pb-4 text-center" data-testid="listening-badge-outcome">
      <p className="text-sm text-muted-foreground" data-testid="listening-badge-reason">{line}</p>
      {canAgree && badge.pointId && <AgreeControl pointId={badge.pointId} viewerId={viewerId} onPositionSaved={onPositionSaved} />}
    </div>
  );
}
