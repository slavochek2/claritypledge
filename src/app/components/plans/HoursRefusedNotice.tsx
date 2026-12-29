/**
 * @file HoursRefusedNotice.tsx
 * @description P1892: says why a transcription did not start (hours-refused.ts). Mounted once for the whole app; it stays until dismissed.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useAuth } from '@/auth';
import { MeetingHoursUsed, type HoursRefusal } from './MeetingHoursUsed';
import { PlanNoticeCard } from './PlanNoticeCard';
import { setHoursRefused, useHoursRefused } from './hours-refused';

export function HoursRefusedNotice() {
  const refused = useHoursRefused();
  return refused ? <Card {...refused} /> : null;
}

function Card({ who, userId }: { who: HoursRefusal; userId: string }) {
  useLanguage();
  const { user } = useAuth();
  const close = () => setHoursRefused(null);
  if (user?.id !== userId) return null;
  return (
    <PlanNoticeCard testId="hours-refused-notice" place="bottom" dismissLabel={t`OK`} onDismiss={close}>
      <MeetingHoursUsed who={who} onFollow={close} />
    </PlanNoticeCard>
  );
}
