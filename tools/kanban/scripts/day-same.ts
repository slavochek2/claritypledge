// P1860 R3: is this the problem that was judged, or another one filed under the same label?
//
// A fingerprint names a label. Some labels name one lasting thing (a token, a held spec, a budget of
// one key): those are the same problem by name. Every other label names a KIND of thing ("unread
// mail", "new access rules"), and a verdict on one member must never hide the next one, so the facts
// in the finding decide.
//
// The list is explicit on purpose. The shape of a label does not say which it is
// (`weekly:action:2.10.1:gitleaks-1` ends in a count), and a label missing here is treated as a kind:
// a mistake shows a card, it never hides one.

import type { DayIssue } from '../src/lib/day'

const NAMED: readonly RegExp[] = [
  // one named object
  /^cp\.tokens:tokens:(expired|expiring|legacy):.+/,
  /^cp\.holds:hold:p\d+$/,
  /^cp\.ops:ops:issue-\d+$/,
  /^cp\.sentry:sentry:.+-[0-9][0-9a-z]*$/,
  /^cp\.quota:quota:.+:log-ingestion$/,
  /^disp\.aikeys:aikeys:sku-spike:.+/,
  /^disp\.budgets:budgets:(over-80|projected-over):.+/,
  // one standing condition: there is only ever one of it
  /^cp\.backup:backup:stale$/,
  /^cp\.blog:blog:down$/,
  /^cp\.testdb:testdb:(slow|unreachable)$/,
  /^disp\.calendar:calendar:not-verified$/,
  /^disp\.credits:credits:baseline-stale$/,
  /^check:.+/,
]
/** Budgets start again each month: last month's overrun is not this month's. */
const MONTHLY = /^disp\.budgets:/

export const namesOneThing = (fp: string): boolean => NAMED.some((r) => r.test(fp))

/** What a finding says, in the producer's own words (the plain-language pass rewrites title and Point A). */
export type Finding = Pick<DayIssue, 'title' | 'point_a' | 'evidence_text' | 'technical'>

const QUOTED = /"([^"\n]{3,120})"|“([^”\n]{3,120})”/g
const TOKEN = /[A-Za-z0-9][\w-]*(?:[/_.][\w-]+)+|\b[0-9a-f]{7,40}\b|\bP\d{3,5}\b|\b\d+(?:[.,]\d+)*\b/gi

/** The facts of a finding: numbers, ids, P-numbers, paths and quoted text. */
export function factsOf(f: Finding): Set<string> {
  const text = [f.technical?.title ?? f.title, f.technical?.point_a ?? f.point_a, f.evidence_text ?? ''].join('\n')
  const out = new Set<string>()
  for (const m of text.matchAll(QUOTED)) out.add((m[1] ?? m[2]).toLowerCase())
  for (const m of text.matchAll(TOKEN)) out.add(m[0].toLowerCase())
  return out
}

/** When a problem was judged (or sent), and the finding that was judged: absent when no report carries it. */
export interface Judged {
  at: string
  finding?: Finding
}

const month = (iso: string) => new Date(iso).toISOString().slice(0, 7)

export function sameProblem(fp: string, then: Judged, now: { at: string; finding: Finding }): boolean {
  if (namesOneThing(fp)) return !MONTHLY.test(fp) || month(then.at) === month(now.at)
  if (!then.finding) return false
  const before = factsOf(then.finding)
  const today = factsOf(now.finding)
  if (!before.size || !today.size) return false
  return [...today].every((x) => before.has(x))
}
