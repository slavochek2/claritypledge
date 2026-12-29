/** The times the chat screens show: a list row's stamp, a day break and a message's clock time. */

import { uiLocale } from '@/i18n/format';
import { t } from '@lingui/core/macro';

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** "Now", "5m", "3h", "Yesterday" and a short date: the stamp on a list row. */
export function listTime(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const at = new Date(iso);
  const mins = Math.floor((now.getTime() - at.getTime()) / 60000);
  if (mins < 1) return t`Now`;
  if (mins < 60) return t`${mins}m`;
  if (isSameDay(at, now)) return at.toLocaleTimeString(uiLocale('device'), { hour: 'numeric', minute: '2-digit' });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(at, yesterday)) return t`Yesterday`;
  return at.toLocaleDateString(uiLocale(), { month: 'short', day: 'numeric' });
}

/** "Today", "Yesterday" or "Monday, October 19". */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (isSameDay(d, now)) return t`Today`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(d, yesterday)) return t`Yesterday`;
  return d.toLocaleDateString(uiLocale(), { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}

export const messageTime = (iso: string) => new Date(iso).toLocaleTimeString(uiLocale('device'), { hour: 'numeric', minute: '2-digit' });
