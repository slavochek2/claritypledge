/**
 * @file PointListeningResult.tsx
 * @description P1725: displays a point-linked listening round's revealed initial check and
 * final live slider understanding on the point card in the event chat (persists after the call),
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
          last.speakerRating === null ||
          last.listenerRating === null
        ) {
          return null;
        }
        const finalSp = s.speakerSlider ?? last.speakerRating;
        const finalLi = s.listenerSlider ?? last.listenerRating;
        const finalLower = Math.min(finalSp, finalLi);
        const finalGap = Math.abs(finalSp - finalLi);
        const initialPair = `${last.speakerRating} · ${last.listenerRating}`;
        const finalPair = `${finalSp} · ${finalLi}`;
        const progression = finalPair !== initialPair ? `${initialPair} → ${finalPair}` : initialPair;
        return (
          <div
            key={s.roundId}
            data-testid="point-listening-result"
            className="rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-2 text-xs text-blue-950"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-blue-900">
                {LISTENING_GAME_UI.pointResultHeading} · {finalLower}/10
              </span>
              {s.threadRootId && onOpenRoundThread && (() => {
                const rootId = s.threadRootId;
                return (
                  <button
                    type="button"
                    onClick={() => onOpenRoundThread(rootId)}
                    className="text-[11px] font-medium text-blue-700 underline-offset-2 hover:underline"
                  >
                    Open
                  </button>
                );
              })()}
            </div>
            <p className="mt-0.5 text-[11px] text-blue-900/85">
              Verified shared understanding {finalLower}
              {finalGap > 0 ? ` · ${finalGap} ${finalGap === 1 ? 'point' : 'points'} gap` : ' · aligned'}
              {` · ${progression}`}
            </p>
          </div>
        );
      })}

      {canStartRound && onStartRound && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid={`point-start-listening-${pointId}`}
          onClick={onStartRound}
          className="min-h-9 w-full gap-1.5 border border-blue-600 text-xs text-blue-600 hover:bg-blue-50 hover:text-blue-700"
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          {LISTENING_GAME_UI.startRound}
        </Button>
      )}
    </div>
  );
}
