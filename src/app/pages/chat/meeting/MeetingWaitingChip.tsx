/**
 * @file MeetingWaitingChip.tsx
 * @description P1825 §3: the host's chip in the meeting call's top row. Pressing it opens the People panel.
 */
import { useLanguage } from '@/i18n/use-language';
import { requestPeopleOpen } from '@/app/components/calls/call-people-intent';
import { WaitingChip } from '@/app/components/calls/WaitingChip';
import { useHostWaiting } from './use-host-waiting';

export function MeetingWaitingChip() {
  useLanguage();
  const { count } = useHostWaiting();
  return <WaitingChip count={count} onClick={requestPeopleOpen} />;
}
