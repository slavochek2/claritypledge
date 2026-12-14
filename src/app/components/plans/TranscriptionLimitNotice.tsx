/**
 * @file TranscriptionLimitNotice.tsx
 * @description P1822: shown after the capture stopped because the month's transcription on the plan is used up.
 */
import { dismissTranscriptionPlanLimit, useTranscriptionPlanLimit } from '@/app/contexts/room-capture-plan-limit';
import { PlanNoticeCard } from './PlanNoticeCard';
import { PlanLimitPrompt } from './PlanLimitPrompt';

export function TranscriptionLimitNotice() {
  const shown = useTranscriptionPlanLimit();
  if (!shown) return null;
  return (
    <PlanNoticeCard testId="transcription-limit-notice" place="bottom" dismissLabel="OK" onDismiss={dismissTranscriptionPlanLimit}>
      <PlanLimitPrompt kind="transcription" onUpgrade={dismissTranscriptionPlanLimit} />
    </PlanNoticeCard>
  );
}
