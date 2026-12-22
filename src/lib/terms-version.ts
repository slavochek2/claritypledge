import { CURRENT_TERMS_VERSION } from '@/lib/constants';

function parse(version: string | null | undefined): { major: number; minor: number } | null {
  const match = /^v(\d+)\.(\d+)$/.exec(version ?? '');
  return match ? { major: Number(match[1]), minor: Number(match[2]) } : null;
}

/**
 * P1893: must this person be asked? Only when the version saved on their account is OLDER than this
 * build's own. Never compare with `!==`: an installed app can still run the previous build (P1587),
 * and to it a newer acceptance made on another device is merely "different". Empty or unreadable: ask.
 */
export function isTermsBehind(accepted: string | null | undefined): boolean {
  const theirs = parse(accepted);
  const ours = parse(CURRENT_TERMS_VERSION);
  if (!theirs || !ours) return accepted !== CURRENT_TERMS_VERSION;
  return theirs.major !== ours.major ? theirs.major < ours.major : theirs.minor < ours.minor;
}
