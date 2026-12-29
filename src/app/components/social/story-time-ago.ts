import { t } from '@lingui/core/macro';

/** How old a story is, down to minutes (the compact story card). */
export function storyAgeByMinutes(timestamp: string): string {
  const now = new Date();
  const then = new Date(timestamp);
  const seconds = Math.floor((now.getTime() - then.getTime()) / 1000);

  if (seconds < 60) return t`just now`;
  if (seconds < 3600) return t`${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return t`${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return t`${Math.floor(seconds / 86400)}d ago`;
  return t`${Math.floor(seconds / 604800)}w ago`;
}

/** How old a story is, down to days (the story detail card). */
export function storyAgeByDays(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return t`Today`;
  if (diffDays === 1) return t`Yesterday`;
  if (diffDays < 7) return t`${diffDays}d ago`;
  if (diffDays < 30) return t`${Math.floor(diffDays / 7)}w ago`;
  return t`${Math.floor(diffDays / 30)}mo ago`;
}
