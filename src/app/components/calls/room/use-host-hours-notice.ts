/**
 * @file use-host-hours-notice.ts
 * @description P1892: "About 30 minutes left this month…", said once per call to the host whose hours can run out during it.
 * Remembered by call once it was said, not by passes: a reload, a rejoin or a second pass for the same call says nothing more.
 */
import { useEffect } from 'react';
import type { UseCall } from '@/lib/calls/use-call';
import { usePageVisible } from '@/app/pages/chat/chat-hooks';
import { USAGE_LINK, USAGE_PATH, hoursLeftMessage } from '@/app/components/plans/plan-usage-model';
import { sayInCall } from './call-notices';

const KEY = 'cp_hours_told';
const KEEP = 10;
/** Holds the "once" when the browser blocks localStorage. */
const toldHere = new Set<string>();

function told(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function remember(callId: string): void {
  toldHere.add(callId);
  try {
    localStorage.setItem(KEY, JSON.stringify([...told(), callId].slice(-KEEP)));
  } catch {
    /* storage blocked: toldHere still holds it for this page */
  }
}

export function useHostHoursNotice(call: Pick<UseCall, 'status' | 'hostHoursLeft'>): void {
  const visible = usePageVisible();
  const callId = call.status === 'in-call' ? call.hostHoursLeft?.callId : undefined;
  const minutes = call.hostHoursLeft?.minutes ?? 0;
  useEffect(() => {
    if (!callId || !visible || toldHere.has(callId) || told().includes(callId)) return;
    remember(callId);
    sayInCall({ id: `hours:${callId}`, kind: 'hours', text: hoursLeftMessage(minutes), link: { to: USAGE_PATH, label: USAGE_LINK } });
  }, [callId, minutes, visible]);
}

export function __resetHoursToldForTests(): void {
  toldHere.clear();
}
