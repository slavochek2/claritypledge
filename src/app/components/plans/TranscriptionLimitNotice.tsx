/**
 * @file TranscriptionLimitNotice.tsx
 * @description P1822: shown after the capture stopped because the month's transcription on the plan is used up.
 */
import { Button } from '@/components/ui/button';
import { dismissTranscriptionPlanLimit, useTranscriptionPlanLimit } from '@/app/contexts/room-capture-plan-limit';
import { UpgradePrompt } from './upgrade-prompt';

export const TRANSCRIPTION_LIMIT_COPY = "This month's transcription time is used up.";

export function TranscriptionLimitNotice() {
  const shown = useTranscriptionPlanLimit();
  if (!shown) return null;
  return (
    <div className="fixed inset-x-3 bottom-20 z-50 mx-auto flex max-w-md flex-col items-center gap-1 rounded-lg border bg-card p-3 shadow-lg">
      <UpgradePrompt testId="transcription-plan-limit" message={TRANSCRIPTION_LIMIT_COPY} />
      <Button variant="ghost" className="min-h-10 text-blue-700 hover:bg-blue-50 hover:text-blue-700" onClick={dismissTranscriptionPlanLimit}>
        OK
      </Button>
    </div>
  );
}
