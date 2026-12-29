import { t } from '@lingui/core/macro';
import { formatTimeAgo } from '@/app/utils/format-time';

/** "5m", "3h", "2d": what formatTimeAgo gives inside a week, as opposed to a short date. */
const isShortAge = (when: string) => /^\d+[mhd]$/.test(when);

/** "2h ago", "just now", or the short date the app already shows past a week ("Oct 3" reads as "on Oct 3"). */
export function agoPhrase(iso: string | null | undefined): string {
  if (!iso) return '';
  const when = formatTimeAgo(iso);
  if (when === t`Just now`) return t`just now`; // i18n-ignore: the same message on both sides, in one language
  if (isShortAge(when)) return t`${when} ago`;
  return t`on ${when}`;
}

/** The time after the dot: "1h ago" as it is; "Just now" and "On Oct 3" start with a capital. */
export function capitalAgoPhrase(iso: string): string {
  const when = formatTimeAgo(iso);
  if (when === t`Just now`) return t`Just now`; // i18n-ignore: the same message on both sides, in one language
  if (isShortAge(when)) return t`${when} ago`;
  return t`On ${when}`;
}
