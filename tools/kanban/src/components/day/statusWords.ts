// P1399: the one status vocabulary (spec §3, rule 7) as data, shared by every status row.

import type { CheckStatus, ConnectionState } from '../../lib/day'

const CHECK: Record<CheckStatus, { icon: string; word: string; cls: 'ok' | 'need' | 'dnr'; title?: string }> = {
  ok: { icon: '✓', word: 'Worked', cls: 'ok' },
  problem: { icon: '!', word: 'Problem', cls: 'need' },
  unproven: { icon: '?', word: 'Not proven', cls: 'need' },
  // A check that did not run proves nothing: it reads as not proven, never as fine.
  'not-run': { icon: '?', word: 'Not proven', cls: 'need' },
  // One word everywhere; "on purpose" lives in the tooltip.
  skipped: { icon: '–', word: 'Skipped', cls: 'dnr', title: 'Skipped on purpose' },
}

/** Unknown statuses (the lib already maps them, this is the belt to its braces) read "Not proven". */
export function checkStatus(s: string) {
  return CHECK[s as CheckStatus] ?? CHECK.unproven
}

export const needsYou = (s: string) => s !== 'ok' && s !== 'skipped'

export function connectionStatus(s: ConnectionState) {
  if (s === 'not-used') return { icon: '–', word: 'Not used this run', cls: 'quiet' as const } // P1489: neutral, never failed or ok
  if (s === 'ok') return { icon: '✓', word: 'Worked', cls: 'ok' as const }
  return s === 'not-connected'
    ? { icon: '✕', word: 'Not connected', cls: 'bad' as const }
    : { icon: '!', word: 'Connected, didn’t work', cls: 'need' as const }
}

/**
 * P1468: the folded list's one line, the same on a card and on a statement (cards still yours +
 * statements not answered). Review F12: when every item still needs the founder, the count is said once.
 */
export const listSummary = (open: number, total: number) => (open === 0 ? `All ${total} answered` : open === total ? `${open} still need you` : `${open} still need you · ${total} items`)

/** "16 Dec" */
export const shortDate = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
