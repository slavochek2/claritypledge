/**
 * @file use-host-hours-notice.ts
 * @description P1892: "About 30 minutes left this month…", said to the host whose hours can run out during this call, each time
 * they enter it (founder, 2026-12-24: said on some joins and not on others, it looked broken). Every join gets its own answer
 * from the server; a reconnect, or the call screen going and coming back, keeps the same one and says nothing more.
 */
import { useEffect } from 'react';
import type { HostHoursLeft } from '@/lib/calls/call-config';
import type { UseCall } from '@/lib/calls/use-call';
import { usePageVisible } from '@/app/pages/chat/chat-hooks';
import { USAGE_LINK, USAGE_PATH, hoursLeftMessage } from '@/app/components/plans/plan-usage-model';
import { sayInCall } from './call-notices';

/** The answers already said. Outside the hook: a minimised call takes its screen away. */
const told = new WeakSet<HostHoursLeft>();
/** One id per join: said again in the same words, it is a new notice with its full time, not the old one left as it was. */
let joins = 0;

export function useHostHoursNotice(call: Pick<UseCall, 'status' | 'hostHoursLeft'>): void {
  const visible = usePageVisible();
  const left = call.status === 'in-call' ? call.hostHoursLeft : null;
  useEffect(() => {
    if (!left || !visible || told.has(left)) return;
    told.add(left);
    sayInCall({ id: `hours:${left.callId}:${++joins}`, kind: 'hours', text: hoursLeftMessage(left.minutes), link: { to: USAGE_PATH, label: USAGE_LINK } });
  }, [left, visible]);
}
