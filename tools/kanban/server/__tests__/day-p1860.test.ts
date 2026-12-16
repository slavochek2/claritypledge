import { describe, it, expect } from 'vitest'
import {
  ACCEPT_90,
  DROP_CHECK,
  RETRY_OTHER,
  agentRows,
  allIssues,
  buildPrompt,
  buildView,
  collect,
  decisionTargetExists,
  founderCards,
  isAgentWork,
  parseDecisions,
  parseLaunches,
  parseReport,
  pendingPreselected,
  validateDecisionInput,
  type DayDecision,
  type DayIssue,
  type DayOption,
  type DayReport,
  type EvaluatedLine,
} from '../../src/lib/day'
import { applyLoops, type GitFacts } from '../../scripts/day-loops'
import { factsOf, namesOneThing, sameProblem } from '../../scripts/day-same'
import { loopNotices } from '../../src/components/day/loops'

/**
 * P1860: the Day page shows only what needs the founder. Everything goes through the real applyLoops
 * and buildView, as the runner and the board do. Every text here is invented (public repo).
 */

const KIND = 'cp.mail:mail:unread'
const NAMED = 'cp.ops:ops:issue-47'
const NO_GIT: GitFacts = { ok: true, branches: [], specs: [] }
const PARK_OPT: DayOption = { id: 'park', label: 'Park: stop asking until I bring it back' }
const AGENT: DayOption[] = [{ id: 'agent', label: 'Give to the agent', agent: true, recommended: true }, PARK_OPT]
const MINE: DayOption[] = [{ id: 'revoke', label: 'Revoke it', recommended: true }, { id: 'keep', label: 'Keep it' }, PARK_OPT]
const WAIT = (label = 'Wait for P1809 to ship'): DayOption[] => [{ id: 'wait', label, recommended: true }, { id: 'apply', label: 'Apply it now' }, PARK_OPT]

const issue = (fp: string, over: Partial<DayIssue> = {}): DayIssue => ({
  fp,
  topic: 'T',
  check: fp.split(':')[0],
  title: 'Mail 481 is unread',
  point_a: 'Mail 481 has waited.',
  obstacle: 'Nobody read it.',
  point_b: 'It is handled.',
  options: AGENT,
  ...over,
})
function run(day: string, issues: DayIssue[], over: Partial<DayReport> = {}): DayReport {
  const checks = [...new Set(issues.map((i) => i.check as string))].map((id) => ({ id, label: id, status: 'problem' as const }))
  const p = parseReport(JSON.parse(JSON.stringify({ schema: 2, pass_id: `run-${day}`, started_at: `${day}T05:00:00Z`, state: 'complete', connections: [], checks, issues, ...over })))
  if (p.kind !== 'ok') throw new Error(`fixture did not parse: ${p.kind}`)
  return p.report
}
const rec = (over: Partial<EvaluatedLine> = {}): EvaluatedLine => ({ kind: 'evaluated', id: 'ev-1', fps: [KIND], cause: 'a newsletter', verdict: 'accepted', expires: '2026-12-31', at: '2026-12-01T09:00:00.000Z', ...over })
const choice = (day: string, fp: string, option_id: string, over: Partial<DayDecision> = {}): DayDecision => ({ kind: 'option', target: fp, option_id, run_id: `run-${day}`, at: `${day}T06:00:00.000Z`, ...over })
/** a launch as the board writes it: the items on the pending line, then "started" on a line of its own */
const launch = (day: string, items: string[], started = true) =>
  parseLaunches(
    [
      { kind: 'sent', id: `s-${day}`, run_id: `run-${day}`, state: 'pending', items, at: `${day}T07:00:00.000Z` },
      ...(started ? [{ kind: 'sent', id: `s-${day}`, run_id: `run-${day}`, state: 'started', at: `${day}T07:00:01.000Z` }] : []),
    ]
      .map((l) => JSON.stringify(l))
      .join('\n'),
  )
const sentTo = (fp: string, option = 'agent') => [`option:${fp}:${option}:`]

type Inputs = Partial<Parameters<typeof applyLoops>[1]>
function page(report: DayReport, inp: Inputs = {}, today: DayDecision[] = []) {
  applyLoops(report, { receipts: [], outcomes: [], earlier: [], git: NO_GIT, now: new Date(report.started_at), ...inp })
  // what the board reads is the file, so every assertion goes through a round trip
  const p = parseReport(JSON.parse(JSON.stringify(report)))
  if (p.kind !== 'ok') throw new Error('unreadable')
  const view = buildView(p.report, [...(inp.decisions ?? []), ...today])
  const where = (fp: string) =>
    (['issues', 'evaluated', 'waiting', 'owned', 'parked'] as const).filter((k) => view[k].some((i) => i.fp === fp)).map((k) => (k === 'issues' ? (isAgentWork(view.issues.find((i) => i.fp === fp)!) ? 'agent' : 'founder') : k))
  return { report: p.report, view, where, card: (fp: string) => allIssues(p.report).find((i) => i.fp === fp)! }
}

describe('R3: the same problem', () => {
  const at = (day: string, over: Partial<DayIssue> = {}) => ({ at: `${day}T05:00:00Z`, finding: issue(KIND, over) })

  it('facts are numbers, ids, P-numbers, paths and quoted text, in the producer’s own words', () => {
    const f = factsOf({ title: 'x', point_a: 'y', evidence_text: 'P1809 changed src/app/a.ts, "Demo login used", 170 rules, 0ad428a7', technical: { title: 'issue 47', point_a: '', obstacle: '', point_b: '' } })
    expect([...f].sort()).toEqual(['0ad428a7', '170', '47', 'demo login used', 'p1809', 'src/app/a.ts'])
    // the plain-language title is not read when the producer's is there
    expect(factsOf({ title: 'Mail 999', point_a: '', technical: { title: 'mail 481', point_a: '', obstacle: '', point_b: '' } })).toEqual(new Set(['481']))
  })
  it('a kind: the same when every fact of today was judged, not when one is new', () => {
    expect(sameProblem(KIND, at('2026-12-01', { title: 'Mails 481, 482', point_a: 'two' }), at('2026-12-02'))).toBe(true)
    expect(sameProblem(KIND, at('2026-12-01'), at('2026-12-02', { title: 'Mails 481, 482' }))).toBe(false)
  })
  it('a kind with no facts on either side, or never seen, is not the same', () => {
    const bare = { title: 'Mail is unread', point_a: 'It waits.' }
    expect(sameProblem(KIND, at('2026-12-01', bare), at('2026-12-02'))).toBe(false)
    expect(sameProblem(KIND, at('2026-12-01'), at('2026-12-02', bare))).toBe(false)
    expect(sameProblem(KIND, at('2026-12-01', bare), at('2026-12-02', bare))).toBe(false)
    expect(sameProblem(KIND, { at: '2026-12-01T05:00:00Z' }, at('2026-12-02'))).toBe(false)
  })
  it('a count says how many, not which: a finding with nothing else in it is never provably the same', () => {
    const table = (name: string) => ({ title: `1 table has no rules: ${name}`, point_a: 'Anyone can read it.' })
    expect(sameProblem(KIND, at('2026-12-01', table('profiles')), at('2026-12-02', table('payments')))).toBe(false)
    expect(sameProblem(KIND, at('2026-12-01', table('`profiles`')), at('2026-12-02', table('`payments`')))).toBe(false)
    expect(sameProblem(KIND, at('2026-12-01', table('`profiles`')), at('2026-12-02', table('`profiles`')))).toBe(true)
    const failing = (name: string, n = 3) => ({ title: `${n} calls returned HTTP 500 in 2026`, point_a: `JSON from ${name}, 99.5% of them` })
    expect(sameProblem(KIND, at('2026-12-01', failing('users')), at('2026-12-02', failing('posts')))).toBe(false)
    expect(sameProblem(KIND, at('2026-12-01', failing('users', 481)), at('2026-12-02', failing('users', 481)))).toBe(true)
    for (const word of ['`500`', 'ERR_TIMED_OUT', 'HTTP/1.1', 'v1.2.3', '"PROD"']) {
      const f = { title: `3 calls failed: ${word}`, point_a: word === '`500`' ? 'They returned HTTP `500`.' : 'They failed.' }
      expect(sameProblem(KIND, at('2026-12-01', f), at('2026-12-02', f)), word).toBe(false)
    }
    for (const quoted of ['"HTTP 500"', '"HTTP 500."', '“status code 503”', '`NOT FOUND`']) {
      const f = { title: `Request failed: ${quoted}`, point_a: 'It failed.' }
      expect(sameProblem(KIND, at('2026-12-01', f), at('2026-12-02', f)), quoted).toBe(false)
    }
    // a plain name with a number is a fact, but proves nothing by itself
    const open = (name: string) => ({ title: `In my_org the table ${name} is open`, point_a: 'It is open.' })
    expect(sameProblem(KIND, at('2026-12-01', open('user2')), at('2026-12-02', open('user3')))).toBe(false)
    expect(sameProblem(KIND, at('2026-12-01', open('user3')), at('2026-12-02', open('user3')))).toBe(true)
    const e2e = { title: '3 e2e tests fail', point_a: 'They fail.' }
    expect(sameProblem(KIND, at('2026-12-01', e2e), at('2026-12-02', e2e))).toBe(false)
    expect([...factsOf({ title: 'dayLoops failed with ENOENT', point_a: 'An AI key' })].sort()).toEqual(['dayloops', 'enoent'])
  })
  it('a named thing is the same whatever the words; a budget only within its month', () => {
    expect(sameProblem(NAMED, at('2026-12-01'), at('2026-12-02', { title: 'Something else entirely, 9' }))).toBe(true)
    const b = 'disp.budgets:budgets:over-80:key1'
    expect(sameProblem(b, at('2026-12-01'), at('2026-12-28', { title: '95%' }))).toBe(true)
    expect(sameProblem(b, at('2026-11-30'), at('2026-12-01'))).toBe(false)
  })
  it('a check that gave no result and a check that found a problem are not the same problem', () => {
    const check = (status: string, detail?: string) => allIssues(run('2026-12-01', [], { checks: [{ id: 'cp.x', label: 'X', status, ...(detail ? { detail } : {}) }] } as Partial<DayReport>)).find((i) => i.fp === 'check:cp.x')!
    const same = (a: DayIssue, b: DayIssue) => sameProblem('check:cp.x', at('2026-12-01', a), at('2026-12-02', b))
    expect(same(check('not-run'), check('not-run', 'timed out'))).toBe(true)
    expect(same(check('not-run'), check('unproven'))).toBe(true)
    expect(same(check('problem', 'file src/a.ts fails'), check('not-run'))).toBe(false)
    expect(same(check('not-run'), check('problem', 'file src/a.ts fails'))).toBe(false)
    expect(same(check('problem', 'file src/a.ts fails'), check('problem', 'file src/a.ts fails'))).toBe(true)
    expect(same(check('problem', 'file src/a.ts fails'), check('problem', 'file src/b.ts fails'))).toBe(false)
    // reworded for the founder, the check's own words are kept beside it
    const reworded = { ...check('not-run'), obstacle: 'Nobody knows.', technical: { title: 'X', point_a: 'X', obstacle: check('not-run').obstacle, point_b: 'X' } }
    expect(same(reworded, check('not-run'))).toBe(true)
  })
  it('a label that only looks like a name is a kind', () => {
    for (const fp of ['cp.weekly:weekly:action:2.10.1:gitleaks-1', KIND, 'cp.rls:rls:new-policies', 'cp.reflect:kdd:uncaptured', 'cp.brand-new:x:thing-12']) expect(namesOneThing(fp), fp).toBe(false)
    for (const fp of [NAMED, 'cp.tokens:tokens:expired:abc', 'cp.holds:hold:p1632']) expect(namesOneThing(fp), fp).toBe(true)
  })
})

describe('R3: a verdict hides only the problem it judged', () => {
  const judged = run('2026-12-01', [issue(KIND)])

  it('same facts: known. A new fact: the agent’s again, and the row says why', () => {
    expect(page(run('2026-12-02', [issue(KIND)]), { earlier: [judged], evaluated: [rec()] }).where(KIND)).toEqual(['evaluated'])
    const changed = page(run('2026-12-02', [issue(KIND, { title: 'Mail 982 is unread' })]), { earlier: [judged], evaluated: [rec()] })
    expect(changed.where(KIND)).toEqual(['agent'])
    expect(loopNotices(changed.card(KIND).loop)[0].text).toContain('shown because the facts changed')
  })
  it('no earlier report carries it: shown', () => {
    expect(page(run('2026-12-02', [issue(KIND)]), { earlier: [], evaluated: [rec()] }).where(KIND)).toEqual(['agent'])
  })
  it('the report judged is the newest one at or before the record, not a later one', () => {
    const later = run('2026-12-02', [issue(KIND, { title: 'Mail 982 is unread' })])
    expect(page(run('2026-12-03', [issue(KIND, { title: 'Mail 982 is unread' })]), { earlier: [judged, later], evaluated: [rec()] }).where(KIND)).toEqual(['agent'])
  })
  it('a threshold decides by the reading, not by the facts', () => {
    const now = (reading: number) => page(run('2026-12-02', [issue(KIND, { title: 'Mail 982 is unread', reading })]), { earlier: [judged], evaluated: [rec({ threshold: 5 })] })
    expect(now(5).where(KIND)).toEqual(['evaluated'])
    expect(now(6).card(KIND).loop?.evaluated?.why_shown).toBe('worse')
  })

  it.each([
    ['needs your yes', { needs_yes: true }],
    ['recommends something only the founder does', { options: MINE }],
  ])('a card that %s is never hidden', (_n, over) => {
    const r = page(run('2026-12-02', [issue(NAMED, over)]), { earlier: [run('2026-12-01', [issue(NAMED, over)])], evaluated: [rec({ fps: [NAMED] })] })
    expect(r.where(NAMED)).toEqual(['founder'])
    expect(loopNotices(r.card(NAMED).loop)[0].text).toContain('shown because it needs you')
  })
  it('a recommended wait is hidden only after the founder chose to wait', () => {
    const waits = { options: WAIT('Wait for the next release') }
    const go = (decisions: DayDecision[]) => page(run('2026-12-02', [issue(NAMED, waits)]), { earlier: [run('2026-12-01', [issue(NAMED, waits)])], evaluated: [rec({ fps: [NAMED] })], decisions }).where(NAMED)
    expect(go([])).toEqual(['founder'])
    expect(go([choice('2026-12-01', NAMED, 'wait')])).toEqual(['evaluated'])
    // taken back, or replaced, before the verdict: no longer their answer
    expect(go([choice('2026-12-01', NAMED, 'wait'), { kind: 'option', target: NAMED, remove: true, run_id: 'run-2026-12-01', at: '2026-12-01T06:01:00.000Z' } as DayDecision])).toEqual(['founder'])
    expect(go([choice('2026-12-01', NAMED, 'wait'), choice('2026-12-01', NAMED, 'apply', { at: '2026-12-01T06:01:00.000Z' })])).toEqual(['founder'])
  })
  it('waiting on one problem is no answer about the next one under the label', () => {
    const waits = (n: number) => issue(KIND, { title: `Mail ${n} is unread`, point_a: 'It waits.', options: WAIT('Wait for the next release') })
    const go = (n: number) => page(run('2026-12-03', [waits(n)]), { earlier: [run('2026-12-01', [waits(481)]), run('2026-12-02', [waits(n)])], decisions: [choice('2026-12-01', KIND, 'wait')], evaluated: [rec({ at: '2026-12-02T09:00:00.000Z' })] }).where(KIND)
    expect(go(481)).toEqual(['evaluated'])
    expect(go(982)).toEqual(['founder'])
  })

  const live: GitFacts = { ok: true, branches: [{ name: 'feature/p1809-guests', tip_at: '2026-12-02T04:00:00Z', first_at: '2026-11-20T00:00:00Z', unshipped: true, subjects: [] }], specs: [] }
  it('a card that recommends waiting on live work folds under Waiting, found from the option’s P-number, with or without a verdict', () => {
    const w = issue(NAMED, { options: WAIT(), needs_yes: true })
    expect(page(run('2026-12-02', [w]), { git: live }).where(NAMED)).toEqual(['waiting'])
    expect(page(run('2026-12-02', [w]), { git: live, earlier: [run('2026-12-01', [w])], evaluated: [rec({ fps: [NAMED] })] }).where(NAMED)).toEqual(['waiting'])
  })
  it('with a live owner, a resurfaced card that recommends anything else still shows', () => {
    const own = issue(NAMED, { title: 'P1809 left 12 rules', needs_yes: true, options: [{ id: 'apply', label: 'Apply it', recommended: true }, { id: 'wait', label: 'Wait for it' }, PARK_OPT] })
    const r = page(run('2026-12-02', [own]), { git: live, earlier: [run('2026-12-01', [own])], evaluated: [rec({ fps: [NAMED] })] })
    expect(r.where(NAMED)).toEqual(['founder'])
  })
})

describe('R4: two failed tries make a new question', () => {
  const D = ['2026-12-01', '2026-12-04', '2026-12-08'] as const
  const today = '2026-12-10'
  const same = (fp = KIND) => D.map((d) => run(d, [issue(fp)]))
  const sends = (days: readonly string[], fp = KIND, option = 'agent') => days.flatMap((d) => launch(d, sentTo(fp, option)))
  const go = (inp: Inputs, over: Partial<DayIssue> = {}, fp = KIND) => page(run(today, [issue(fp, over)]), { earlier: same(fp), ...inp })

  it('one failed try: still the agent’s, and it goes out again by itself', () => {
    const r = go({ receipts: sends([D[0]]) })
    expect(r.card(KIND).loop?.tries).toEqual({ count: 1, first: D[0], last: D[0] })
    expect(r.where(KIND)).toEqual(['agent'])
    expect(collect(r.view).issues.map((x) => [x.issue.fp, x.option_id])).toEqual([[KIND, 'agent']])
    expect(pendingPreselected(r.view).map((d) => d.target)).toEqual([KIND])
  })
  it('two, one of them recorded as fixed in between: the founder’s question, and nothing is sent unasked', () => {
    const r = go({ receipts: sends([D[0], D[2]]), evaluated: [rec({ verdict: 'fixed', at: `${D[0]}T09:00:00.000Z` })] })
    expect(r.card(KIND).loop?.tries).toEqual({ count: 2, first: D[0], last: D[2], ask: true })
    expect(r.where(KIND)).toEqual(['founder'])
    const c = r.card(KIND)
    expect(c.options.map((o) => o.id)).toEqual([RETRY_OTHER, ACCEPT_90, DROP_CHECK, 'park'])
    expect(c.options[c.recommended_index].id).toBe(RETRY_OTHER)
    expect(loopNotices(c.loop).map((n) => n.text)).toContain('Tried 2 times in 30 days, and it is back.')
    expect(collect(r.view).issues).toEqual([])
    expect(pendingPreselected(r.view)).toEqual([])
  })
  it('two sends of one run are one try', () => {
    expect(go({ receipts: [...launch(D[0], sentTo(KIND)), ...launch(D[0], sentTo(KIND)).map((l) => ({ ...l, id: 'again' }))] }).card(KIND).loop?.tries?.count).toBe(1)
  })
  it.each([
    ['a launch that never started', { receipts: [...launch(D[0], sentTo(KIND), false), ...launch(D[2], sentTo(KIND))] }],
    ['a verdict of accepted before the next send', { receipts: sends([D[0], D[2]]), evaluated: [rec({ at: `${D[0]}T09:00:00.000Z`, expires: '2026-12-05' })] }],
    ['a verdict of false with no send after it', { receipts: sends([D[0], D[2]]), evaluated: [rec({ verdict: 'false' as const, at: `${D[2]}T09:00:00.000Z`, expires: '2026-12-09' })] }],
    ['the founder’s choice to wait', { receipts: [...sends([D[0]], KIND, 'wait'), ...sends([D[2]])] }],
    ['a try more than 30 days ago', { receipts: [...launch('2026-11-09', sentTo(KIND)), ...launch(D[2], sentTo(KIND))], earlier: [run('2026-11-09', [issue(KIND)]), ...same()] }],
  ])('%s does not count', (_n, inp) => {
    const r = go(inp as Inputs)
    expect(r.card(KIND).loop?.tries).toMatchObject({ count: 1 })
    expect(r.card(KIND).loop?.tries?.ask).toBeUndefined()
  })
  it('a verdict on another problem under the label does not cancel a try at this one', () => {
    const other = run('2026-12-02', [issue(KIND, { title: 'Mail 982 is unread', point_a: 'It waits.' })])
    const r = page(run(today, [issue(KIND)]), { earlier: [...same(), other], receipts: sends([D[0], D[2]]), evaluated: [rec({ at: '2026-12-02T09:00:00.000Z' })] })
    expect(r.card(KIND).loop?.tries).toMatchObject({ count: 2, ask: true })
    expect(r.where(KIND)).toEqual(['founder'])
  })
  it('the last verdict is the last by the clock, whatever time zone it was written in', () => {
    const r = page(run(today, [issue(KIND)]), {
      earlier: same(),
      receipts: sends([D[0], D[2]]),
      evaluated: [rec({ id: 'ev-a', at: `${D[0]}T17:00:00.000+07:00` }), rec({ id: 'ev-b', verdict: 'fixed', at: `${D[0]}T11:00:00.000Z` })],
    })
    expect(r.card(KIND).loop?.tries).toMatchObject({ count: 2, ask: true })
  })
  it('a check that still finds a problem is a failed try whatever it found; one that now gives no result is another matter', () => {
    const day = (d: string, status: string, detail: string) => run(d, [], { checks: [{ id: 'cp.x', label: 'X', status, detail }] } as Partial<DayReport>)
    const go = (status: string) => page(day(today, status, 'file src/c.ts fails'), { earlier: [day(D[0], 'problem', 'file src/a.ts fails'), day(D[2], 'problem', 'file src/b.ts fails')], receipts: sends([D[0], D[2]], 'check:cp.x') })
    expect(go('problem').card('check:cp.x').loop?.tries).toMatchObject({ count: 2, ask: true })
    expect(go('not-run').card('check:cp.x').loop?.tries?.count ?? 0).toBe(0)
  })
  describe('a finding that names nothing ("the digest is stale")', () => {
    const stale = (n: number, what = 'digest') => issue(KIND, { title: `The ${what} is stale`, point_a: `It has not changed for ${n} days.` })
    const earlier = [run(D[0], [stale(3)]), run(D[2], [stale(7)])]
    it('is not sent for ever: after two failed tries it is the founder’s question', () => {
      const r = page(run(today, [stale(9)]), { earlier, receipts: sends([D[0], D[2]]) })
      expect(r.card(KIND).loop?.tries).toMatchObject({ count: 2, ask: true })
      expect(r.where(KIND)).toEqual(['founder'])
      expect(collect(r.view).issues).toHaveLength(0)
    })
    it('a finding that does name something is not a try at one that does not', () => {
      expect(page(run(today, [stale(9)]), { earlier: same(), receipts: sends([D[0], D[2]]) }).card(KIND).loop?.tries?.count ?? 0).toBe(0)
    })
    it('Accept it holds while the card says the same thing, small counts aside', () => {
      const next = (i: DayIssue) => page(run('2026-12-11', [i]), { earlier: [...earlier, run(today, [stale(9)])], receipts: sends([D[0], D[2]]), decisions: [choice(today, KIND, ACCEPT_90)] }).where(KIND)
      expect(next(stale(10))).toEqual(['evaluated'])
      expect(next(stale(10, 'calendar'))).not.toEqual(['evaluated'])
      expect(next(stale(300))).not.toEqual(['evaluated'])
      expect(next(issue(KIND))).not.toEqual(['evaluated'])
    })
    it('an agent’s verdict on it still hides nothing: it proves nothing about today', () => {
      expect(page(run(D[2], [stale(3)]), { earlier: [run(D[0], [stale(3)])], evaluated: [rec({ at: `${D[0]}T09:00:00.000Z` })] }).where(KIND)).toEqual(['agent'])
    })
  })
  it('a budget starts again each month, also when its text names nothing', () => {
    const B = 'disp.budgets:budgets:projected-over:k1'
    const over = (n: number) => issue(B, { title: 'A key is on pace to pass its cap', point_a: `It is at ${n} percent.` })
    const nov = [run('2026-11-28', [over(80)]), run('2026-11-30', [over(85)])]
    const receipts = ['2026-11-28', '2026-11-30'].flatMap((d) => launch(d, sentTo(B)))
    const decisions = [choice('2026-11-30', B, ACCEPT_90)]
    expect(page(run('2026-12-01', [over(90)]), { earlier: nov, receipts }).card(B).loop?.tries?.count ?? 0).toBe(0)
    expect(page(run('2026-12-01', [over(90)]), { earlier: nov, decisions }).where(B)).toEqual(['agent'])
    expect(page(run('2026-11-30', [over(90)]), { earlier: [nov[0]], decisions: [choice('2026-11-28', B, ACCEPT_90)] }).where(B)).toEqual(['evaluated'])
  })
  it('founder cards of one cause are brought together, as separate cards', () => {
    const mine = (n: number, cause?: string) => issue(`cp.ops:ops:issue-${n}`, { title: `Issue ${n}`, options: MINE, ...(cause ? { cause } : {}) })
    const order = (cause?: string) => founderCards(page(run(today, [mine(101, cause), mine(102), mine(103, cause)])).view).map((i) => i.fp.slice(-3))
    expect(order()).toEqual(['101', '102', '103'])
    expect(order('one-decision')).toEqual(['101', '103', '102'])
  })
  it('accepting what a check found does not hide that it did not run', () => {
    const day = (d: string, status: string) => run(d, [], { checks: [{ id: 'cp.x', label: 'X', status, detail: 'tests exit 1' }] } as Partial<DayReport>)
    const go = (status: string) => page(day('2026-12-11', status), { earlier: [day(today, 'problem')], decisions: [choice(today, 'check:cp.x', ACCEPT_90)] })
    expect(go('problem').where('check:cp.x')).toEqual(['evaluated'])
    expect(go('not-run').where('check:cp.x')).toEqual(['agent'])
  })
  it('a question to the agent is not a try: it answers and does not act', () => {
    const asked = [D[0], D[2]].flatMap((d) => launch(d, [`option:${KIND}:own:Is this ours?`]))
    const noted = [D[0], D[2]].flatMap((d) => launch(d, [`option:${KIND}:own:Only staging`]))
    expect(page(run(today, [issue(KIND)]), { earlier: same(), receipts: asked }).card(KIND).loop?.tries?.count ?? 0).toBe(0)
    expect(page(run(today, [issue(KIND)]), { earlier: same(), receipts: noted }).card(KIND).loop?.tries).toMatchObject({ count: 2, ask: true })
  })
  it('a send for a label that starts with this one is not a try at this one', () => {
    const long = `${NAMED}:followup`
    const both = [issue(NAMED), issue(long)]
    const r = page(run(today, both), { earlier: D.map((d) => run(d, both)), receipts: [D[0], D[2]].flatMap((d) => launch(d, sentTo(long))) })
    expect(r.card(long).loop?.tries).toMatchObject({ count: 2 })
    expect(r.card(NAMED).loop?.tries?.count ?? 0).toBe(0)
    expect(r.where(NAMED)).toEqual(['agent'])
  })
  it('tries at another problem under the same label do not count', () => {
    const r = go({ receipts: sends([D[0], D[2]]) }, { title: 'Mail 982 is unread' })
    expect(r.card(KIND).loop?.tries).toEqual({ count: 0 })
    expect(r.where(KIND)).toEqual(['agent'])
  })
  it('after another way failed too, accepting it is recommended', () => {
    const c = go({ receipts: [...sends([D[0]]), ...sends([D[2]], KIND, RETRY_OTHER)] }).card(KIND)
    expect(c.options[c.recommended_index].id).toBe(ACCEPT_90)
  })
  it('the founder’s own cards and a fault with an owner keep their question', () => {
    expect(go({ receipts: sends([D[0], D[2]], NAMED) }, { options: MINE }, NAMED).card(NAMED).options.map((o) => o.id)).toEqual(['revoke', 'keep', 'park'])
    const owned: GitFacts = { ok: true, branches: [{ name: 'feature/p1809-guests', tip_at: `${today}T04:00:00Z`, first_at: `${D[0]}T00:00:00Z`, unshipped: true, subjects: [] }], specs: [] }
    expect(go({ receipts: sends([D[0], D[2]]), git: owned }, { title: 'Mail 481 waits for P1809' }).card(KIND).options.map((o) => o.id)).not.toContain(RETRY_OTHER)
  })
  it('a check cannot file the three ids', () => {
    const r = run(today, [issue(KIND, { options: [{ id: RETRY_OTHER, label: 'x' }, { id: ACCEPT_90, label: 'y' }, { id: DROP_CHECK, label: 'z' }, ...MINE] })])
    expect(r.issues[0].options.map((o) => o.id)).toEqual(['revoke', 'keep', 'park'])
  })
  it('the prompt asks why the earlier tries did not hold before anything is touched', () => {
    const r = page(run(today, [issue(KIND)]), { earlier: same(), receipts: sends([D[0], D[2]]) }, [choice(today, KIND, RETRY_OTHER)])
    const p = buildPrompt(r.report, r.view)
    expect(p).toContain(`Try another way: 2 tries since ${D[0]} did not hold`)
  })
  it('a report written before this change keeps the old rule: a failed send is not sent again unasked', () => {
    const r = run(today, [issue(KIND)], { loops: { git: 'ok', resolved: [], cards: { [KIND]: { sent: { at: `${D[0]}T07:00:00.000Z`, outcome: 'still-open', attempts: 1, run_id: `run-${D[0]}`, sent_id: 's' } } } } } as unknown as Partial<DayReport>)
    const v = buildView(r, [])
    expect(founderCards(v).map((i) => i.fp)).toEqual([KIND])
    expect(v.issues[0].options.map((o) => o.id)).toEqual(['agent', 'park'])
  })

  describe('the founder’s own answer holds for 90 days', () => {
    const tried = { receipts: sends([D[0], D[2]]) }
    const reports = [...same(), run(today, [issue(KIND)])]
    const onDay = (day: string, decisions: DayDecision[], receipts = tried.receipts, over: Partial<DayIssue> = {}) => page(run(day, [issue(KIND, over)]), { earlier: reports, receipts, decisions })
    const accepted = [choice(today, KIND, ACCEPT_90)]

    it('Accept it: the server takes it, nothing is sent', () => {
      const r = go(tried)
      expect(decisionTargetExists(r.report, { kind: 'option', target: KIND, option_id: ACCEPT_90 })).toBe(true)
      expect(validateDecisionInput({ kind: 'option', target: KIND, option_id: ACCEPT_90 }).ok).toBe(true)
      const after = page(run(today, [issue(KIND)]), { earlier: same(), ...tried }, accepted)
      expect(collect(after.view).count).toBe(0)
      expect(buildPrompt(after.report, after.view)).not.toContain('Mail 481')
    })
    it.each([['the next run', '2026-12-11'], ['day 89', '2027-03-09']])('%s: known, as the founder’s', (_n, day) => {
      const r = onDay(day, accepted)
      expect(r.where(KIND)).toEqual(['evaluated'])
      expect(r.card(KIND).loop?.evaluated).toMatchObject({ by_founder: true, cause: 'you accepted it', expires: '2027-03-10' })
    })
    it('day 91, new facts, a needs-yes card, or taking it back: not hidden', () => {
      expect(onDay('2027-03-11', accepted).where(KIND)).toEqual(['agent'])
      expect(onDay('2026-12-11', accepted, tried.receipts, { title: 'Mail 982 is unread' }).where(KIND)).toEqual(['agent'])
      expect(onDay('2026-12-11', accepted, tried.receipts, { needs_yes: true }).where(KIND)).toEqual(['founder'])
      expect(onDay('2026-12-11', [...accepted, { kind: 'option', target: KIND, remove: true, run_id: `run-${today}`, at: `${today}T08:00:00.000Z` }]).where(KIND)).toEqual(['founder'])
    })
    it('Bring back on a later run shows the question again at once', () => {
      const back: DayDecision = { kind: 'option', target: KIND, remove: true, run_id: 'run-2026-12-11', at: '2026-12-11T06:00:00.000Z' }
      const r = page(run('2026-12-11', [issue(KIND)]), { earlier: reports, receipts: tried.receipts, decisions: accepted }, [back])
      expect(r.where(KIND)).toEqual(['founder'])
    })
    it('when it no longer holds, the card says why, and an agent’s older verdict does not stand in for it', () => {
      const why = (day: string, over: Partial<DayIssue> = {}, evaluated: EvaluatedLine[] = []) =>
        page(run(day, [issue(KIND, over)]), { earlier: reports, receipts: tried.receipts, decisions: accepted, evaluated }).card(KIND).loop?.evaluated
      expect(why('2027-03-11')).toMatchObject({ by_founder: true, hidden: false, why_shown: 'expired' })
      expect(why('2026-12-11', { title: 'Mail 982 is unread' })).toMatchObject({ by_founder: true, hidden: false, why_shown: 'changed' })
      const older = rec({ threshold: 5 })
      expect(why('2026-12-11', { title: 'Mail 982 is unread', reading: 1 }, [older])).toMatchObject({ by_founder: true, hidden: false })
      expect(why('2026-12-11', { title: 'Mail 982 is unread', reading: 1 }, [{ ...older, at: `${today}T20:00:00.000Z` }])).toMatchObject({ id: 'ev-1', hidden: true })
    })
    it('after Bring back, an older verdict does not hide it again on the next run; a newer one may', () => {
      const back: DayDecision = { kind: 'option', target: KIND, remove: true, run_id: `run-${today}`, at: `${today}T12:00:00.000Z` }
      const next = (at: string) => page(run('2026-12-11', [issue(KIND)]), { earlier: reports, receipts: tried.receipts, decisions: [...accepted, back], evaluated: [rec({ at })] })
      expect(next(`${today}T10:00:00.000Z`).card(KIND).loop?.evaluated?.hidden).toBe(false)
      expect(next(`${today}T10:00:00.000Z`).where(KIND)).not.toEqual(['evaluated'])
      expect(next(`${today}T14:00:00.000Z`).where(KIND)).toEqual(['evaluated'])
    })
    it('Drop the check is sent as the founder’s decision, and hides only once a launch carried it', () => {
      const drop = [choice(today, KIND, DROP_CHECK)]
      const now = page(run(today, [issue(KIND)]), { earlier: same(), ...tried }, drop)
      expect(buildPrompt(now.report, now.view)).toContain(`Drop the check: change cp.mail so it stops raising ${KIND}`)
      expect(onDay('2026-12-11', drop).where(KIND)).toEqual(['founder'])
      expect(onDay('2026-12-11', drop, [...tried.receipts, ...launch(today, sentTo(KIND, DROP_CHECK), false)]).where(KIND)).toEqual(['founder'])
      const r = onDay('2026-12-11', drop, [...tried.receipts, ...launch(today, sentTo(KIND, DROP_CHECK))])
      expect(r.where(KIND)).toEqual(['evaluated'])
    })
  })
})

describe('R1: every fault has exactly one place', () => {
  it('founder card, agent row, known, waiting, in an open spec, parked: the page’s set is the report’s set', () => {
    const faults = [
      issue('a.mine:a:b', { options: MINE }),
      issue('a.bot:a:b'),
      issue(NAMED),
      issue('a.wait:a:b', { options: WAIT() }),
      issue('cp.quota:quota:p1:log-ingestion', { title: 'P1810 caps the logs' }),
      issue('a.park:a:b', { options: MINE }),
    ]
    const git: GitFacts = {
      ok: true,
      branches: [{ name: 'feature/p1809-guests', tip_at: '2026-12-02T04:00:00Z', first_at: '2026-11-20T00:00:00Z', unshipped: true, subjects: [] }],
      specs: [{ pnum: 'p1810', open: true, created: '2026-11-25', last_commit_at: '2026-12-01T00:00:00Z', title: 'Cap the logs', text: 'day-owns: cp.quota:quota:p1:log-ingestion' }],
    }
    const r = page(run('2026-12-02', faults), { git, earlier: [run('2026-12-01', faults)], evaluated: [rec({ fps: [NAMED] })], decisions: [choice('2026-12-01', 'a.park:a:b', 'park')] })
    const places = Object.fromEntries(allIssues(r.report).map((i) => [i.fp, r.where(i.fp)]))
    expect(places).toEqual({
      'a.mine:a:b': ['founder'],
      'a.bot:a:b': ['agent'],
      [NAMED]: ['evaluated'],
      'a.wait:a:b': ['waiting'],
      'cp.quota:quota:p1:log-ingestion': ['owned'],
      'a.park:a:b': ['parked'],
    })
  })
})

describe('R1: a note and a Park on an agent row', () => {
  const X = 'a.one:x:y'
  const Y = 'a.two:x:y'
  const Z = 'a.three:x:y'
  const report = run('2026-12-02', [issue(X, { title: 'One' }), issue(Y, { title: 'Two' }), issue(Z, { title: 'Three' })])
  const lines = [choice('2026-12-02', X, 'own', { text: 'Only the staging one' }), choice('2026-12-02', Y, 'park')]
  const view = buildView(report, lines)

  it('both stay rows of the card today', () => {
    expect(agentRows(view).map((i) => i.fp).sort()).toEqual([X, Y, Z].sort())
  })
  it('the untouched row and the note go out, the parked one does not', () => {
    expect(collect(view).issues.map((x) => [x.issue.fp, x.option_id]).sort()).toEqual([[X, 'own'], [Z, 'agent']].sort())
  })
  it('the noted row keeps its details in the prompt, with the note', () => {
    const p = buildPrompt(report, view)
    const fixes = p.slice(p.indexOf('Fix these'))
    expect(fixes).toContain('One')
    expect(fixes).toContain('My note: Only the staging one')
    expect(p).not.toContain('Two')
  })
  it('the decisions file holds one line per action', () => {
    expect(parseDecisions(lines.map((l) => JSON.stringify(l)).join('\n')).lines).toHaveLength(2)
  })
})
