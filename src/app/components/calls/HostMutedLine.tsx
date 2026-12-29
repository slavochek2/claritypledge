/**
 * @file HostMutedLine.tsx
 * @description P1865: the "host muted you" line for the bar and floating window. Its own file so they, which every opening of
 * the app loads, do not pull in the full call notices (P1587 opening budget).
 */
import { useLanguage } from '@/i18n/use-language';
import type { UseCall } from '@/lib/calls/use-call';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';

/** P1865: "The host muted you." where the person is, when the call is minimised to the bar or the floating window (review
 *  round 2, Codex). Gone once they unmute. The full call screen says it among its notices below. */
export function HostMutedLine({ call, testId, className }: { call: Pick<UseCall, 'hostMuted' | 'muted'>; testId: string; className?: string }) {
  useLanguage();
  if (call.hostMuted !== true || !call.muted) return null;
  return <p role="status" data-testid={testId} className={className}>{ROOM_CALL_COPY.hostMuted}</p>;
}

