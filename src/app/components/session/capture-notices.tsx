/**
 * @file capture-notices.tsx
 * @description What the capture bar's fallback mounts once for the whole app, on every page: the "Transcript ready" toast
 * (P1604), P1892's refused start and P1845's early Mirror warning. P1917: loaded right after opening, not with it.
 */
import { HoursRefusedNotice } from '@/app/components/plans/HoursRefusedNotice';
import { PlanUsageWarning } from '@/app/components/plans/PlanUsageWarning';
import { TranscriptReadyWatcher } from './transcript-ready-watcher';

export default function CaptureNotices() {
  return (
    <>
      <TranscriptReadyWatcher />
      <HoursRefusedNotice />
      <PlanUsageWarning />
    </>
  );
}
