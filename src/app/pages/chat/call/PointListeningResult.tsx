/**
 * @file PointListeningResult.tsx
 * @description P1725 Solution 10: displays a point-linked listening round's history and last
 * verified shared understanding on the point card in the event chat (persists after the call),
 * plus the "Start a listening round" button when in an active event call.
 */
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { PointListeningSummary } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';

interface Props {
  pointId: string;
  summaries: PointListeningSummary[];
  canStartRound: boolean;
  onStartRound?: () => void;
  onOpenRoundThread?: (rootId: string) => void;
}

export function PointListeningResult({
  pointId,
  summaries,
  canStartRound,
  onStartRound,
  onOpenRoundThread,
}: Props) {
  if (summaries.length === 0 && !canStartRound) return null;

  return (
    <div className="mt-1.5 space-y-1.5" data-testid={`point-listening-section-${pointId}`}>
      {summaries.map((s) => {
        const last = s.lastVerified;
        if (
          !last ||
          last.verifiedUnderstanding === null ||
          last.ratingGap === null ||
          last.speakerRating === null ||
          last.listenerRating === null
        ) {
          return null;
        }
        const progression = s.checks
          .filter((c) => c.speakerRating !== null && c.listenerRating !== null)
          .map((c) => `${c.speakerRating} · ${c.listenerRating}`)
          .join(' → ');
        return (
          <div
            key={s.roundId}
            data-testid="point-listening-result"
            className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-900"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 font-semibold text-blue-800">
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {LISTENING_GAME_UI.pointResultHeading}
              </span>
              {s.threadRootId && onOpenRoundThread && (
                <button
                  type="button"
                  onClick={() => {
                    if (s.threadRootId) onOpenRoundThread(s.threadRootId);
                  }}
                  className="text-xs font-medium text-blue-700 underline-offset-2 hover:underline"
                >
                  View thread
                </button>
              )}
            </div>
            <p className="mt-1 font-medium text-blue-900" data-testid="point-listening-verified">
              {LISTENING_GAME_UI.verifiedResult(
                last.verifiedUnderstanding,
                last.ratingGap,
                last.speakerRating,
                last.listenerRating,
              )}
            </p>
            {s.checks.length > 1 && (
              <p className="mt-0.5 text-[11px] tabular-nums text-blue-700" data-testid="point-listening-history">
                {progression}
              </p>
            )}
          </div>
        );
      })}

      {canStartRound && onStartRound && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid={`point-start-listening-round-${pointId}`}
          className="min-h-10 w-full text-xs"
          onClick={onStartRound}
        >
          <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          {LISTENING_GAME_UI.startRound}
        </Button>
      )}
    </div>
  );
}
