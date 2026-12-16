// P1578: the loops the /day runner closes. Called by day-render.ts when it assembles a report.
//
//   A. What became of every send. The ledger already records that an agent was sent a fault
//      (decisions.jsonl `sent` receipts, pending then started). Nothing recorded whether it worked,
//      so the next run raised the same fault as if nothing had happened. Now each run resolves every
//      earlier send to one of: fixed, still-open, never-started.
//   B. Who owns an issue. An open spec, or an unshipped branch, that names the issue by an EXACT
//      token: a P-number, the Sentry short id (with the word "sentry"), the fault's cause slug, or
//      the fault key as a branch name. No text similarity, no grouping of distinct Sentry issues.
//   C. Waiting on in-flight work. A card that offers "wait" and has a live owner is collapsed as
//      "waiting on <owner>"; when the owner has had no commit in 7 days (or is gone) it escalates.
//   D. Whether an earlier verdict still hides a card, and how often an agent already tried (P1860):
//      both are about the same PROBLEM, not the same label (day-same.ts).
//
// Everything is written into the report as annotations (`report.loops`); the board only renders
// them. The ledger stays append-only: outcomes and waits are new lines, never rewrites.
//
// Rules this file owns:
//   - "Fixed" needs a check that RAN this pass (ok or problem) and the fault absent from what it
//     reported. A check that did not run (not-run, unproven, skipped, or unknown) never counts: the
//     send stays unresolved and no line is written.
//   - Local git only, no fetch. Any git failure means owners are unknown: the report still builds.

import { execFileSync } from 'child_process'
import { existsSync, readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import {
  ACCEPT_90,
  ACCEPT_DAYS,
  DROP_CHECK,
  OWNER_STALE_DAYS,
  OWN,
  PARK,
  RETRY_OTHER,
  allIssues,
  connectionBroken,
  isInsightCard,
  isQuestionText,
  type DayDecision,
  type DayIssue,
  type DayLoop,
  type DayLoops,
  type DayReport,
  type EvaluatedLine,
  type EvaluatedWhy,
  type IssueView,
  type LoopEvaluated,
  type LaunchReceipt,
  type LoopOutcome,
  type LoopOwner,
  type LoopResolved,
  type LoopTries,
  type OutcomeLine,
} from '../src/lib/day'
import { FP_ALIASES } from './day-fp-aliases'
import { sameKindOfResult, sameProblem, type Finding } from './day-same'

const DAY_MS = 86_400_000
/** The checks whose fault, owned by an open spec, is not raised as a card at all (spec D). */
const SUPPRESS_WHEN_OWNED = new Set(['cp.quota'])

// ---------------------------------------------------------------------------------------
// Tokens.

/** Lowercase alphanumeric words: `fix/sentry-3z-fb` → fix, sentry, 3z, fb. */
export const tokensOf = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

/** Does `phrase` appear as consecutive words in `words`? */
function contiguous(words: string[], phrase: string[]): boolean {
  if (!phrase.length || phrase.length > words.length) return false
  for (let i = 0; i + phrase.length <= words.length; i++) {
    if (phrase.every((w, k) => words[i + k] === w)) return true
  }
  return false
}

// ---------------------------------------------------------------------------------------
// A. Sends.

/** A sent item `option:<fp>:<option id>:<text>`; fingerprints hold colons, option ids never do. */
export function parseSentItem(item: string, knownFps: ReadonlySet<string>): { fp: string; option_id: string } | null {
  if (!item.startsWith('option:')) return null
  const rest = item.slice('option:'.length)
  for (const fp of [...knownFps].sort((a, b) => b.length - a.length)) {
    if (!rest.startsWith(`${fp}:`)) continue
    const m = /^([A-Za-z0-9._-]{1,40}):/.exec(rest.slice(fp.length + 1))
    if (m) return { fp, option_id: m[1] }
  }
  // a fingerprint no report knows: only answers with no free text parse safely
  const m = /^(.+):([A-Za-z0-9._-]{1,40}):$/.exec(rest)
  return m ? { fp: m[1], option_id: m[2] } : null
}

interface Send { fp: string; option_id: string; sent_id: string; at: string; run_id: string; state: string }

function checkIdOf(fp: string, known: Map<string, DayIssue>): string {
  if (fp.startsWith('check:')) return fp.slice('check:'.length)
  return known.get(fp)?.check ?? fp.split(':')[0]
}

interface Resolution { resolved: LoopResolved[]; sent: Record<string, NonNullable<DayLoop['sent']>> }

function resolveSends(report: DayReport, earlier: DayReport[], receipts: LaunchReceipt[], outcomes: OutcomeLine[], present: Set<string>): Resolution {
  const started = Date.parse(report.started_at)
  const known = new Map<string, DayIssue>()
  for (const r of [...earlier, report]) for (const i of allIssues(r)) known.set(i.fp, i)
  const knownFps = new Set(known.keys())

  // every send before this pass, per fingerprint, oldest first. Failed launches never counted as sent.
  const sends = new Map<string, Send[]>()
  for (const l of [...receipts].sort((a, b) => a.at.localeCompare(b.at))) {
    if ((l.state !== 'pending' && l.state !== 'started') || l.run_id === report.pass_id || !(Date.parse(l.at) < started)) continue
    for (const item of l.items) {
      const p = parseSentItem(item, knownFps)
      if (!p) continue
      const list = sends.get(p.fp) ?? []
      list.push({ ...p, sent_id: l.id, at: l.at, run_id: l.run_id, state: l.state })
      sends.set(p.fp, list)
    }
  }

  // What EARLIER passes already recorded as fixed: a fault that comes back after one is a new
  // fault, not the same attempt. This pass's own lines are ignored here, so a second render of the
  // same pass reads exactly like the first.
  const fixedBefore = new Map<string, Set<string>>() // fp → sent ids
  for (const o of outcomes) {
    if (o.outcome !== 'fixed' || !o.sent_id || o.run_id === report.pass_id) continue
    fixedBefore.set(o.fp, (fixedBefore.get(o.fp) ?? new Set()).add(o.sent_id))
  }

  // A check whose connection is down still reads "problem", but its card moved to the connection
  // row, so the fault is absent from the page without being fixed: treat it as not run.
  const down = new Set(report.connections.filter((c) => connectionBroken(c.state)).map((c) => c.id))
  const status = new Map(report.checks.map((c) => [c.id, c.connection && down.has(c.connection) ? 'not-run' : c.status]))
  // Absence proves a fix only when the check ran and enumerated its faults: an ok result, or a
  // problem result that still filed at least one detailed finding. A bare "problem" with no
  // finding may simply have failed to list what is wrong.
  const detailed = new Set(report.issues.map((i) => i.check ?? i.fp.split(':')[0]))
  const provesAbsence = (id: string) => {
    const st = status.get(id)
    return st === 'ok' || (st === 'problem' && detailed.has(id))
  }
  const resolved: LoopResolved[] = []
  const sent: Resolution['sent'] = {}
  for (const [fp, all] of sends) {
    const done = fixedBefore.get(fp)
    let from = 0
    if (done) all.forEach((s, k) => { if (done.has(s.sent_id)) from = k + 1 })
    const window = all.slice(from)
    if (!window.length) continue
    const last = window[window.length - 1]
    const isPresent = present.has(fp)
    let outcome: LoopOutcome | null = null
    if (!isPresent && provesAbsence(checkIdOf(fp, known))) outcome = 'fixed'
    else if (isPresent) outcome = last.state === 'pending' ? 'never-started' : 'still-open'
    if (!outcome) continue // the check did not run: not fixed, not open, not recorded
    resolved.push({ fp, outcome, sent_id: last.sent_id, sent_at: last.at, run_id: last.run_id })
    if (outcome === 'fixed') continue
    // "agent sent, not fixed" is about an agent's work: a wait is not a send
    const work = window.filter((s) => s.option_id !== 'wait')
    const tail = work[work.length - 1]
    if (tail) sent[fp] = { outcome, at: tail.at, run_id: tail.run_id, sent_id: tail.sent_id, attempts: work.length }
  }
  return { resolved, sent }
}

// ---------------------------------------------------------------------------------------
// B. Owners.

export interface GitBranch {
  name: string
  /** ISO time of the newest commit */
  tip_at: string
  /** ISO time of its first commit that main does not have */
  first_at?: string
  /** it has commits main does not have: a fix exists and has not shipped */
  unshipped: boolean
  /** subjects of the commits main does not have */
  subjects: string[]
}

export interface GitSpec {
  /** lowercase, `p1530` */
  pnum: string
  /** in features/, not done or archived */
  open: boolean
  created?: string
  last_commit_at?: string
  title?: string
  text: string
}

export interface GitFacts {
  /** false when local git could not be read: every owner is then unknown */
  ok: boolean
  branches: GitBranch[]
  specs: GitSpec[]
}

const ownerText = (i: DayIssue) => [i.fp, i.cause, i.title, i.technical?.title].filter(Boolean).join(' ')

/** The word the fault key ends in: `cp.sentry:sentry:javascript-react-3z` → 3z; null when it is not a Sentry fault. */
function sentryShortId(i: DayIssue): string | null {
  const key = i.fp.split(':').pop() ?? ''
  const isSentry = i.check === 'cp.sentry' || i.fp.startsWith('cp.sentry:') || tokensOf(i.fp).includes('sentry')
  const t = tokensOf(key)
  return isSentry && t.length >= 2 ? t[t.length - 1] : null
}

/**
 * The fingerprints a spec CLAIMS, on a line of its own: `day-owns: <fp> <fp>`. A spec that only
 * mentions a fingerprint (as an example, or in the story of how it was found) owns nothing: the real
 * 2026-10-27 run showed this very spec "owning" two faults it quotes.
 */
function claims(text: string): Set<string> {
  const out = new Set<string>()
  for (const m of text.matchAll(/^[ \t>*-]*day-owns:[ \t]*(.+)$/gm)) for (const t of m[1].split(/[\s,`]+/)) if (t) out.add(t)
  return out
}

interface Cand { branch?: GitBranch; spec?: GitSpec }

/**
 * Who owns this issue, from exact tokens only (spec B). Null when nobody does, or git is unreadable.
 * The newest-moving candidate wins. An open spec outranks a bare branch as the NAME of the owner, and
 * lends its created date; the branch lends the last commit.
 */
export function ownerFor(issue: DayIssue, facts: GitFacts, now: Date): LoopOwner | null {
  if (!facts.ok) return null
  // P-numbers count from the card's identity and headline only: the explanation fields mention
  // past work ("regressed after P1442") that does not own the fault.
  // P1860: "Wait for P1809 to ship" names its owner too, when waiting is what the card recommends.
  const waitLabel = issue.options.find((o) => o.recommended && o.id === 'wait')?.label ?? ''
  const pTokens = new Set([...`${ownerText(issue)} ${waitLabel}`.matchAll(/\bP(\d{3,5})\b/g)].map((m) => `p${m[1]}`))
  const short = sentryShortId(issue)
  const causePhrase = issue.cause ? tokensOf(issue.cause.split(':').pop() ?? '') : []
  const keyPhrase = tokensOf(issue.fp.split(':').pop() ?? '')

  const branches: GitBranch[] = []
  for (const b of facts.branches) {
    if (!b.unshipped) continue // a branch already merged to main owns nothing
    const name = tokensOf(b.name)
    const subjects = b.subjects.map(tokensOf)
    const hit =
      [...pTokens].some((p) => name.includes(p) || subjects.some((s) => s.includes(p))) ||
      (short !== null && ((name.includes('sentry') && name.includes(short)) || subjects.some((s) => s.includes('sentry') && s.includes(short)))) ||
      (causePhrase.length >= 2 && (contiguous(name, causePhrase) || subjects.some((s) => contiguous(s, causePhrase)))) ||
      (keyPhrase.length >= 2 && contiguous(name, keyPhrase))
    if (hit) branches.push(b)
  }
  const specs = facts.specs.filter((s) => s.open && (pTokens.has(s.pnum) || claims(s.text).has(issue.fp)))
  if (!branches.length && !specs.length) return null

  const newest = <T,>(xs: T[], at: (x: T) => string | undefined) => xs.slice().sort((a, b) => (at(b) ?? '').localeCompare(at(a) ?? ''))[0]
  const cand: Cand = { branch: newest(branches, (b) => b.tip_at), spec: newest(specs, (s) => s.last_commit_at ?? s.created) }
  const last = [cand.branch?.tip_at, cand.spec?.last_commit_at ?? cand.spec?.created].filter(Boolean).sort().pop()
  const idle = last && Number.isFinite(Date.parse(last)) ? Math.max(0, Math.floor((now.getTime() - Date.parse(last)) / DAY_MS)) : undefined
  const owner: LoopOwner = cand.spec
    ? {
        kind: 'spec',
        ref: cand.spec.pnum.toUpperCase(),
        label: cand.spec.title ? `${cand.spec.pnum.toUpperCase()} ${cand.spec.title}`.slice(0, 160) : cand.spec.pnum.toUpperCase(),
        state: 'live',
      }
    : { kind: 'branch', ref: (cand.branch as GitBranch).name, label: (cand.branch as GitBranch).name, state: 'live' }
  const since = cand.spec?.created ?? cand.branch?.first_at ?? cand.branch?.tip_at
  if (since) owner.since = since.slice(0, 10)
  if (last) owner.last_commit_at = last
  if (idle !== undefined) {
    owner.idle_days = idle
    if (now.getTime() - Date.parse(last as string) > OWNER_STALE_DAYS * DAY_MS) owner.state = 'stale'
  }
  if (cand.branch?.unshipped) owner.unshipped = true
  return owner
}

// ---------------------------------------------------------------------------------------
// The report.

export interface LoopInputs {
  receipts: LaunchReceipt[]
  /** the outcome lines already in decisions.jsonl */
  outcomes: OutcomeLine[]
  earlier: DayReport[]
  git: GitFacts
  now: Date
  /** P1605: the evaluated records already in decisions.jsonl; absent = the feature is off */
  evaluated?: EvaluatedLine[]
  /** P1707: the founder's decisions, for the unanswered-note check (day-notes.ts); absent = the check is off */
  decisions?: DayDecision[]
  /** P1707 review F: the weekly-insight ledger's verdicts, so an insight note answered with the verdict CLI counts as answered */
  insightVerdicts?: { key: string; at?: string }[]
}

function checkRan(report: DayReport, v: DayIssue): boolean {
  const down = new Set(report.connections.filter((c) => connectionBroken(c.state)).map((c) => c.id))
  const check = report.checks.find((c) => c.id === (v.check ?? v.fp.split(':')[0]))
  // P1736: many steps file findings without recording a check row (disp.0d, disp.0f, cp.health,
  // cp.w1, the weeklies...). A finding FILED in this pass's report proves its step ran. Cards built
  // at read time (run:no-checks; `check:` fps, which evaluate() already refuses) are not filed, so
  // they never satisfy a record, and a check row that says not-run still ignores records (P1605).
  if (!check) return report.issues.some((i) => i.fp === v.fp)
  return (check.status === 'ok' || check.status === 'problem') && !(check.connection && down.has(check.connection))
}

/**
 * P1655: a card that can never ask the founder for anything folds into the same "already evaluated"
 * bucket, on evidence the finding carries (set from this run's own output; absent = the card shows):
 *  - projected-over with a cap verified this run: the cap is the designed stop. An 80% warning is
 *    not folded by it (the key may serve prod).
 *  - any budget finding of a key marked retiring (replaced, due for revoke).
 * The caller has already established that the check ran this pass.
 */
export function foldRule(report: DayReport, v: DayIssue, now: Date): LoopEvaluated | null {
  if (v.check !== 'disp.budgets') return null
  let rule: string | null = null
  if (v.retiring === true && v.fp.startsWith('disp.budgets:budgets:projected-over:')) rule = 'retiring-key'
  else if (v.cap_verified === true && v.fp.startsWith('disp.budgets:budgets:projected-over:')) rule = 'cap-verified'
  if (!rule) return null
  const cause = rule === 'cap-verified' ? 'a hard spend cap was verified this run and is the designed stop' : 'the key is replaced and due to be revoked'
  return { id: `rule-${rule}`, cause, verdict: 'accepted', expires: new Date(report.started_at).toISOString().slice(0, 10), at: now.toISOString(), hidden: true }
}

/** What a record or a send is compared against: the runs that carried the fault. */
interface Past {
  earlier: readonly DayReport[]
  decisions: readonly DayDecision[]
  receipts: readonly LaunchReceipt[]
  /** every fingerprint of these runs: one can be the start of another, so a sent item is read against all */
  fps: ReadonlySet<string>
}

const isFp = (issueFp: string, fp: string) => issueFp === fp || FP_ALIASES[issueFp] === fp

/** Each earlier report is searched once per fault of today's; its cards are built once. */
const cardsOf = new WeakMap<DayReport, IssueView[]>()
/** The fault as a given run reported it; undefined when that run did not carry it. */
function seenIn(report: DayReport | undefined, fp: string): Finding | undefined {
  if (!report) return undefined
  if (!cardsOf.has(report)) cardsOf.set(report, allIssues(report))
  return cardsOf.get(report)?.find((i) => isFp(i.fp, fp))
}

/** The newest run that carried the fault and started at or before `at`: what a verdict was about. */
function judged(earlier: readonly DayReport[], fp: string, at: string): Finding | undefined {
  const upto = Date.parse(at)
  const carried = earlier.filter((r) => Date.parse(r.started_at) <= upto).sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
  for (const r of carried) {
    const s = seenIn(r, fp)
    if (s) return s
  }
  return undefined
}

const optionLines = (decisions: readonly DayDecision[], fp: string) => decisions.filter((d) => d.kind === 'option' && isFp(d.target, fp))
/** The option the producer recommended, before the loop changes what the card offers. */
const recommendedOf = (v: IssueView) => v.options[v.recommended_index]

/**
 * P1860 R3: is this the founder's to answer? A verdict never hides such a card. The one exception is a
 * recommended `wait` the founder chose on this same problem by the time of the record.
 */
function needsFounder(v: IssueView, rec: EvaluatedLine, past: Past, today: { at: string; finding: Finding }): boolean {
  const o = recommendedOf(v)
  const answers = optionLines(past.decisions, v.fp)
  // brought back after the verdict: the founder wants to see it, until a newer verdict
  if (answers.some((d) => d.remove && Date.parse(d.at) > Date.parse(rec.at))) return true
  if (o?.id === 'wait') {
    // what the founder's answer was when the verdict was written: a wait taken back or replaced is not one
    const stood = answers.filter((d) => Date.parse(d.at) <= Date.parse(rec.at)).pop()
    if (!stood || stood.remove === true || stood.option_id !== 'wait') return true
    // and it was about the problem they saw then, not about the next one under the label
    return !sameProblem(v.fp, { at: stood.at, finding: seenIn(past.earlier.find((r) => r.pass_id === stood.run_id), v.fp) }, today)
  }
  return v.needs_yes === true || isInsightCard(v) || o?.agent !== true
}

const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * DAY_MS).toISOString().slice(0, 10)

/**
 * P1860 R4: "Accept it" and a delivered "Drop the check" are the founder's own record for 90 days,
 * read from their last choice on the card. A dropped check nobody was told about hides nothing.
 */
function founderRecord(v: IssueView, past: Past, now: Date): { ev: LoopEvaluated; about?: Finding } | null {
  if (v.needs_yes) return null
  const last = optionLines(past.decisions, v.fp).filter((d) => Date.parse(d.at) < now.getTime()).pop()
  if (!last || last.remove || (last.option_id !== ACCEPT_90 && last.option_id !== DROP_CHECK)) return null
  if (last.option_id === DROP_CHECK) {
    const key = `option:${last.target}:${DROP_CHECK}:`
    if (!past.receipts.some((l) => l.state === 'started' && l.run_id === last.run_id && l.items.includes(key))) return null
  }
  return {
    ev: {
      id: last.option_id,
      cause: last.option_id === ACCEPT_90 ? 'you accepted it' : 'you dropped this check',
      verdict: 'accepted',
      expires: addDays(last.at, ACCEPT_DAYS),
      at: last.at,
      hidden: true,
      by_founder: true,
    },
    about: seenIn(past.earlier.find((r) => r.pass_id === last.run_id), v.fp),
  }
}

/** A `check:` card IS the report that its check gave no result, so the founder's answer about it holds. */
const checkLooked = (report: DayReport, v: IssueView) => v.fp.startsWith('check:') || checkRan(report, v)

/**
 * P1605: has an earlier record evaluated this issue's cause? Null (no annotation at all, the card
 * behaves exactly as before) when no record matches OR the issue's check did not run this pass:
 * "did not look" never satisfies a record. Otherwise the annotation says whether the card hides.
 * P1860 R3: it hides only while the problem is the one that was judged, and never a card that is the
 * founder's to answer.
 */
export function evaluate(report: DayReport, v: IssueView, records: readonly EvaluatedLine[], now: Date, past: Past): LoopEvaluated | null {
  const day = new Date(report.started_at).toISOString().slice(0, 10)
  const today = { finding: v, at: report.started_at }
  const mine = founderRecord(v, past, now)
  const same = !!mine && sameProblem(v.fp, { at: mine.ev.at, finding: mine.about }, today)
  if (mine && day <= mine.ev.expires && checkLooked(report, v) && same) return mine.ev
  // it no longer holds: the card says so, unless an agent judged the fault again since
  const lapsed: LoopEvaluated | null = mine && checkLooked(report, v) ? { ...mine.ev, hidden: false, why_shown: same ? 'expired' : 'changed' } : null
  if (v.fp.startsWith('check:')) return lapsed
  let rec: EvaluatedLine | undefined
  for (const r of records) {
    if (!r.fps.some((f) => f === v.fp || FP_ALIASES[f] === v.fp) || !(Date.parse(r.at) < now.getTime())) continue
    if (!rec || Date.parse(r.at) > Date.parse(rec.at) || (Date.parse(r.at) === Date.parse(rec.at) && r.id > rec.id)) rec = r
  }
  if (lapsed && (!rec || Date.parse(rec.at) < Date.parse(lapsed.at))) return lapsed
  const ran = checkRan(report, v)
  if (!rec) return ran ? foldRule(report, v, now) : null
  if (!ran) return null
  let why: EvaluatedWhy | undefined
  if (rec.verdict === 'fixed') why = 'fixed-returned'
  else if (day > rec.expires) why = 'expired'
  else if (rec.threshold !== undefined && (typeof v.reading !== 'number' || !Number.isFinite(v.reading))) why = 'unmeasurable'
  else if (rec.threshold !== undefined && (v.reading as number) > rec.threshold) why = 'worse'
  else if (needsFounder(v, rec, past, today)) why = 'needs-you'
  // a threshold with a reading says how bad is still fine: the number itself is then not a new fact
  else if (rec.threshold === undefined && !sameProblem(v.fp, { at: rec.at, finding: judged(past.earlier, v.fp, rec.at) }, today)) why = 'changed'
  return { id: rec.id, cause: rec.cause, verdict: rec.verdict, expires: rec.expires, at: rec.at, hidden: !why, ...(why ? { why_shown: why } : {}) }
}

const TRY_WINDOW_DAYS = 30
/** choices that did not hand the fault to an agent to fix */
const NOT_A_TRY = ['wait', PARK, ACCEPT_90, DROP_CHECK]

/**
 * P1860 R4: how often an agent was really sent for this same problem in the last 30 days, and it is
 * reported again. One try per run. A send the agent answered with "accepted" or "false" was not a
 * failed fix, and neither was one for another problem under the same label.
 */
export function failedTries(report: DayReport, v: IssueView, records: readonly EvaluatedLine[], past: Past): LoopTries {
  const started = Date.parse(report.started_at)
  const today = { finding: v, at: report.started_at }
  const known = new Set([v.fp, ...Object.keys(FP_ALIASES).filter((f) => FP_ALIASES[f] === v.fp)])
  const sends = past.receipts
    .filter((l) => l.state === 'started' && l.run_id !== report.pass_id && Date.parse(l.at) < started)
    .flatMap((l) => l.items.map((item) => ({ l, item, p: parseSentItem(item, past.fps) })))
    .filter((x) => x.p && known.has(x.p.fp) && !NOT_A_TRY.includes(x.p.option_id))
    // a question asks the agent to answer, and not to act before that
    .filter((x) => !(x.p?.option_id === 'ask' || (x.p?.option_id === OWN && isQuestionText(x.item))))
    .map((x) => ({ at: x.l.at, run_id: x.l.run_id, option_id: x.p?.option_id }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const runs = new Map<string, string>()
  let other = false
  sends.forEach((s, k) => {
    const at = Date.parse(s.at)
    if (at < started - TRY_WINDOW_DAYS * DAY_MS) return
    const until = k + 1 < sends.length ? Date.parse(sends[k + 1].at) : started
    const verdict = records
      .filter((r) => r.fps.some((f) => known.has(f)) && Date.parse(r.at) > at && Date.parse(r.at) <= until)
      // a verdict on another problem under the label says nothing about this one
      .filter((r) => sameProblem(v.fp, { at: r.at, finding: judged(past.earlier, v.fp, r.at) }, today))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id))
      .pop()
    if (verdict && verdict.verdict !== 'fixed') return
    const sentFor = seenIn(past.earlier.find((r) => r.pass_id === s.run_id), v.fp)
    // a `check:` card sends the agent to make the check pass: still not passing, in the same way, is a failed try
    // (and so is one whose report is gone: the worst of it is a question asked early)
    const still = v.fp.startsWith('check:') ? !sentFor || sameKindOfResult(sentFor, v) : sameProblem(v.fp, { at: s.at, finding: sentFor }, today)
    if (!still) return
    if (!runs.has(s.run_id)) runs.set(s.run_id, s.at)
    if (s.option_id === RETRY_OTHER) other = true
  })
  const days = [...runs.values()].map((x) => new Date(x).toISOString().slice(0, 10)).sort()
  return { count: days.length, ...(days.length ? { first: days[0], last: days[days.length - 1] } : {}), ...(other ? { other: true } : {}) }
}

/**
 * Annotate `report` in place with `report.loops`, and return the ledger lines this pass adds: an
 * outcome per resolved send not yet recorded, and a `waiting` per waiting card for this pass.
 */
export function applyLoops(report: DayReport, inp: LoopInputs): { lines: OutcomeLine[] } {
  delete report.loops
  const views = allIssues(report)
  const present = new Set(views.map((i) => i.fp))
  const { resolved, sent } = resolveSends(report, inp.earlier, inp.receipts, inp.outcomes, present)

  // the newest earlier report that carried a fault remembers who owned it then
  const before = [...inp.earlier].sort((a, b) => b.started_at.localeCompare(a.started_at))
  // Only the immediately previous run counts: a fault absent there was fixed, and its return is a
  // new fault that inherits no earlier owner or alarm.
  const prevCard = (fp: string): DayLoop | undefined => before[0]?.loops?.cards?.[fp]
  const prevOwner = (fp: string): LoopOwner | undefined => prevCard(fp)?.owner

  const past: Past = { earlier: inp.earlier, decisions: inp.decisions ?? [], receipts: inp.receipts, fps: new Set([...inp.earlier, report].flatMap((r) => allIssues(r).map((i) => i.fp))) }
  const cards: Record<string, DayLoop> = {}
  const waits: { fp: string; owner: string }[] = []
  for (const v of views) {
    const card: DayLoop = {}
    let ev = evaluate(report, v, inp.evaluated ?? [], inp.now, past)
    const tries = failedTries(report, v, inp.evaluated ?? [], past)
    if (sent[v.fp]) card.sent = sent[v.fp]
    // stamped whenever an agent was sent, so the page knows the count is per problem (0 = another problem)
    if (sent[v.fp] || tries.count) card.tries = tries
    const waitsOnly = recommendedOf(v)?.id === 'wait'
    const hasWait = v.options.some((o) => o.id === 'wait')
    let owner = ownerFor(v, inp.git, inp.now)
    if (!owner && inp.git.ok) {
      const prev = prevOwner(v.fp)
      // it was owned on an earlier run and is not found now: only a wait card needs to hear about it
      if (prev && hasWait) owner = { ...prev, state: 'gone' }
    }
    if (owner) {
      card.owner = owner
      if (hasWait && owner.state === 'live') {
        card.waiting = true
        // P1860 R3: a card that only recommends waiting on live work asks nothing, whatever a verdict says
        if (waitsOnly) ev = null
        if (!ev) waits.push({ fp: v.fp, owner: owner.ref }) // with a record it is either hidden or a full card: it waits on nothing
      } else if (hasWait) {
        card.escalated = { why: owner.state === 'gone' ? 'gone' : 'idle', ...(owner.idle_days !== undefined ? { days: owner.idle_days } : {}) }
      }
      if (owner.kind === 'spec' && owner.state === 'live' && SUPPRESS_WHEN_OWNED.has(v.check ?? '')) card.suppressed = true
    }
    // git unreadable this run: an escalation already raised stands, rather than quietly reverting
    // to an unasked wait because the evidence for it could not be re-read
    if (!inp.git.ok) {
      const last = prevCard(v.fp)
      if (last?.owner && !card.owner) card.owner = last.owner // yesterday's owner, so tomorrow can tell if it went
      if (hasWait && !card.escalated && last?.escalated && last.owner) card.escalated = last.escalated
    }
    // P1578 first: an owner that stopped moving breaks through a record, so the escalation is seen
    if (ev && card.escalated && (ev.hidden || ev.why_shown === 'changed' || ev.why_shown === 'needs-you')) ev = { ...ev, hidden: false, why_shown: 'owner-moved' }
    if (ev) card.evaluated = ev
    // A record that no longer holds shows the card (spec): a live owner must not fold it away again.
    if (ev && !ev.hidden) {
      delete card.waiting
      delete card.suppressed
    }
    // P1860 R4: the new question. An owner, the founder's own cards and a card an agent's verdict hides
    // keep theirs; one the founder accepted is the question again if they bring it back.
    if (tries.count >= 2 && !card.owner && (!ev?.hidden || ev.by_founder) && !v.needs_yes && !isInsightCard(v) && recommendedOf(v)?.agent === true) tries.ask = true
    if (Object.keys(card).length) cards[v.fp] = card
  }
  const loops: DayLoops = { git: inp.git.ok ? 'ok' : 'failed', resolved, cards }
  report.loops = loops

  const have = new Set(inp.outcomes.map((o) => `${o.outcome}|${o.outcome === 'waiting' ? o.run_id : o.sent_id}|${o.fp}`))
  const lines: OutcomeLine[] = []
  for (const r of resolved) {
    if (have.has(`${r.outcome}|${r.sent_id}|${r.fp}`)) continue
    lines.push({ kind: 'outcome', outcome: r.outcome, fp: r.fp, sent_id: r.sent_id, for_run: r.run_id, run_id: report.pass_id })
  }
  for (const w of waits) {
    if (have.has(`waiting|${report.pass_id}|${w.fp}`)) continue
    lines.push({ kind: 'outcome', outcome: 'waiting', fp: w.fp, owner: w.owner, run_id: report.pass_id })
  }
  return { lines }
}

// ---------------------------------------------------------------------------------------
// Local git. Read-only, no fetch, every call bounded; any failure means "owner unknown".

export type GitRun = (args: string[]) => string

const realGit = (root: string): GitRun => (args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf-8', timeout: 15_000, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })

const CLOSED_STATUS = new Set(['done', 'all-done', 'rejected', 'archived'])

export function readGitFacts(root: string, git: GitRun = realGit(root)): GitFacts {
  const bad: GitFacts = { ok: false, branches: [], specs: [] }
  try {
    const refs = git(['for-each-ref', '--format=%(refname:short)%09%(committerdate:iso-strict)', 'refs/heads'])
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('\t') as [string, string])
    if (!refs.some(([n]) => n === 'main')) return bad
    const branches: GitBranch[] = []
    for (const [name, tip_at] of refs) {
      // a backup is a copy of work, not someone doing it
      if (name === 'main' || name.startsWith('backup/')) continue
      const rows = git(['log', `main..${name}`, '--format=%cI%x09%s', '-n', '300']).split('\n').filter(Boolean)
      branches.push({
        name,
        tip_at,
        ...(rows.length ? { first_at: rows[rows.length - 1].split('\t')[0] } : {}),
        unshipped: rows.length > 0,
        subjects: rows.map((r) => r.split('\t').slice(1).join('\t')),
      })
    }
    // newest commit date per file under features/, in one call
    const lastAt = new Map<string, string>()
    let at = ''
    for (const l of git(['log', '--format=@@%cI', '--name-only', '-n', '3000', '--', 'features/']).split('\n')) {
      if (l.startsWith('@@')) at = l.slice(2)
      else if (l && at && !lastAt.has(l)) lastAt.set(l, at)
    }
    const dir = join(root, 'features')
    const specs: GitSpec[] = []
    for (const f of existsSync(dir) ? readdirSync(dir) : []) {
      const m = /^p(\d+)_.*\.md$/.exec(f)
      if (!m) continue
      const text = readFileSync(join(dir, f), 'utf-8')
      const fm = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
      const field = (k: string) => new RegExp(`^${k}:\\s*['"]?([^'"\\n#]+?)['"]?\\s*(?:#.*)?$`, 'm').exec(fm)?.[1]
      const title = /^#\s*P\d+:\s*(.+)$/m.exec(text)?.[1]?.trim()
      specs.push({
        pnum: `p${m[1]}`,
        open: !CLOSED_STATUS.has((field('status') ?? '').trim()),
        ...(field('created_date') ? { created: field('created_date')?.trim() } : {}),
        ...(lastAt.get(`features/${f}`) ? { last_commit_at: lastAt.get(`features/${f}`) } : {}),
        ...(title ? { title: title.slice(0, 100) } : {}),
        text,
      })
    }
    return { ok: true, branches, specs }
  } catch {
    return bad
  }
}
