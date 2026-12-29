/**
 * @file PointListeningResult.tsx
 * @description P1725: a point-linked listening round's result on the point card in the event chat
 * (persists after the call). UAT round 2: one compact line, "Listening round · {n}/10" and Open,
 * plus "Request to listen" under it when in a call (P1857 round 7, D90: RequestToListenUnder).
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import type { PointListeningSummary } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { RequestToListenUnder } from './RequestToListenUnder';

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
  useLanguage();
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
        const finalLower = Math.min(s.speakerSlider ?? last.speakerRating, s.listenerSlider ?? last.listenerRating);
        const rootId = s.threadRootId;
        return (
          <div
            key={s.roundId}
            data-testid="point-listening-result"
            className="flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-xs text-blue-950"
          >
            <span className="font-semibold text-blue-900">
              {LISTENING_GAME_UI.pointResultHeading} · {finalLower}/10
            </span>
            {rootId && onOpenRoundThread && (
              <button
                type="button"
                onClick={() => onOpenRoundThread(rootId)}
                className="min-h-8 px-1 text-[11px] font-medium text-blue-700 underline-offset-2 hover:underline"
              >
                <Trans>Open</Trans>
              </button>
            )}
          </div>
        );
      })}

      {canStartRound && onStartRound && <RequestToListenUnder testId={`point-start-listening-${pointId}`} onPress={onStartRound} />}
    </div>
  );
}
