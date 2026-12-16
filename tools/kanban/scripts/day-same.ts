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

import { NO_RESULT, type DayIssue } from '../src/lib/day'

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
]
/** Budgets start again each month: last month's overrun is not this month's. */
const MONTHLY = /^disp\.budgets:/

export const namesOneThing = (fp: string): boolean => NAMED.some((r) => r.test(fp))

/** What a finding says, in the producer's own words (the plain-language pass rewrites title and Point A). */
export type Finding = Pick<DayIssue, 'title' | 'point_a' | 'evidence_text' | 'technical'> & Partial<Pick<DayIssue, 'obstacle'>>

const noResult = (f: Finding) => (f.technical?.obstacle ?? f.obstacle) === NO_RESULT
/** A `check:` card covers two things: the check gave no result, or it found a problem. One never answers for the other. */
export const sameKindOfResult = (a: Finding, b: Finding) => noResult(a) === noResult(b)
/** the finding in the producer's own words */
const words = (f: Finding) => [f.technical?.title ?? f.title, f.technical?.point_a ?? f.point_a, f.evidence_text ?? ''].join('\n')

const QUOTED = /"([^"\n]{3,120})"|“([^”\n]{3,120})”|`([^`\n]{2,120})`/g
const TOKEN = /[A-Za-z0-9][\w-]*(?:[/_.][\w-]+)+|\b[0-9a-f]{7,40}\b|\bP\d{3,5}\b|\b\d+(?:[.,]\d+)*\b/gi
/** names written without a separator: camelCase and words in capitals (`dayLoops`, `ENOENT`) */
const CAMEL = /\b[a-z]+[A-Z]\w*\b/g
const CAPITALS = /\b[A-Z]{4,}\b/g
/** a plain name with a number (`user3`, `node-2`): a new one is a new fact, but `e2e` or `s3` names no single thing */
const NUMBERED = /\b[A-Za-z]+-?\d[\w-]*\b/g
/** Counts below 100, decimals, years and status codes ("1 table", "HTTP 500") are true of many problems; "mail 481" is not. */
const LOOSE_NUMBER = /^(\d{1,2}|(19|20)\d\d|\d+[.,][\d.,]+)$/
/** Words any problem can carry: in capitals (`ERR_TIMED_OUT`), a protocol (`HTTP/1.1`), a version (`v1.2`). A P-number is not one. */
const LOOSE_WORD = /^([A-Z]+(_[A-Z]+)*|https?\/[\d.]+|v\d+(\.\d+)*)$/
const loose = (x: string) => LOOSE_NUMBER.test(x) || LOOSE_WORD.test(x) || LOOSE_WORD.test(x.toLowerCase())
const STATUS = /\b(?:HTTP|status|code)\W{0,3}(\d{3})\b/gi
const STATUS_WORD = /^(http|status|code|error)$/i
/** quoted text made only of loose words and a status code ("HTTP 500", "NOT FOUND") */
const loosePhrase = (x: string) => (x.replace(STATUS, ' ').match(/[A-Za-z0-9](?:[\w./-]*\w)?/g) ?? []).every((w) => loose(w) || STATUS_WORD.test(w))

/**
 * The facts of a finding: numbers, ids, P-numbers, paths, code names and quoted text. A fact is marked
 * true when it can name one thing; a loose number or word cannot, quoted or not.
 */
function read(f: Finding): Map<string, boolean> {
  const text = words(f)
  const out = new Map<string, boolean>()
  for (const m of text.matchAll(CAPITALS)) out.set(m[0].toLowerCase(), false)
  for (const re of [TOKEN, CAMEL]) for (const m of text.matchAll(re)) out.set(m[0].toLowerCase(), !loose(m[0]))
  for (const m of text.matchAll(NUMBERED)) if (!out.has(m[0].toLowerCase())) out.set(m[0].toLowerCase(), false)
  for (const m of text.matchAll(QUOTED)) {
    const x = m[1] ?? m[2] ?? m[3]
    out.set(x.toLowerCase(), !loosePhrase(x))
  }
  // last: a status code stays one in quotes too
  for (const m of text.matchAll(STATUS)) out.set(m[1], false)
  return out
}
export const factsOf = (f: Finding): Set<string> => new Set(read(f).keys())

/** When a problem was judged (or sent), and the finding that was judged: absent when no report carries it. */
export interface Judged {
  at: string
  finding?: Finding
}

const month = (iso: string) => new Date(iso).toISOString().slice(0, 7)

export function sameProblem(fp: string, then: Judged, now: { at: string; finding: Finding }): boolean {
  if (namesOneThing(fp)) return !MONTHLY.test(fp) || month(then.at) === month(now.at)
  if (!then.finding) return false
  if (fp.startsWith('check:')) {
    if (!sameKindOfResult(then.finding, now.finding)) return false
    if (noResult(now.finding)) return true // one standing condition; a problem is told by its facts, like any kind
  }
  const before = factsOf(then.finding)
  const today = read(now.finding)
  if (![...today.values()].some(Boolean)) return false
  return [...today.keys()].every((x) => before.has(x))
}

/** Does this finding name anything? "The digest is stale" does not. */
const names = (f: Finding) => [...read(f).values()].some(Boolean)

/**
 * For the founder's own answer, which was about the card as they read it: the same problem, or a card
 * that names nothing and says the same thing again. Counts below 100 may move ("stale for 3 days", "4 days").
 */
export function sameCard(fp: string, then: Judged, now: { at: string; finding: Finding }): boolean {
  const same = sameProblem(fp, then, now)
  if (same || namesOneThing(fp)) return same
  if (!then.finding || names(now.finding) || !sameKindOfResult(then.finding, now.finding)) return false
  const said = (f: Finding) => words(f).replace(/\b\d{1,2}\b/g, '#')
  return said(then.finding) === said(now.finding)
}

/**
 * For counting tries: did the send leave this unsolved? Here the mistake to avoid is the other one, an
 * agent sent for ever with nobody asked, so a finding that names nothing is told by its label alone.
 * A `check:` card sends the agent to make the check pass: not passing in the same way is a failed try,
 * and so is one whose report is gone.
 */
export function stillThere(fp: string, then: Judged, now: { at: string; finding: Finding }): boolean {
  if (fp.startsWith('check:')) return !then.finding || sameKindOfResult(then.finding, now.finding)
  if (namesOneThing(fp)) return sameProblem(fp, then, now)
  return sameProblem(fp, then, now) || (!!then.finding && !names(then.finding) && !names(now.finding))
}
