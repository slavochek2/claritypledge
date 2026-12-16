import { describe, it, expect } from 'vitest'
import { buildView, parseReport, type DayCheck, type DayConnection, type DayDecision, type DayIssue, type DayReport } from '../../src/lib/day'
import { agentGroups, buildChecklist } from '../../src/components/day/checklist'

/** P1860 R7 (replaces P1609): what stands outside the cards. Every text here is invented (public repo). */

const RUN = '2026-11-04T05-00-00Z'
const ok = (r: DayReport) => {
  const p = parseReport(JSON.parse(JSON.stringify(r)))
  if (p.kind !== 'ok') throw new Error(`fixture did not parse: ${p.kind}`)
  return p.report
}
const agentOpts = () => [
  { id: 'agent', label: 'Give to the agent', agent: true, recommended: true },
  { id: 'park', label: 'Park: stop asking until I bring it back' },
]
const mineOpts = () => [
  { id: 'revoke', label: 'Revoke it', recommended: true },
  { id: 'keep', label: 'Keep it' },
  { id: 'park', label: 'Park: stop asking until I bring it back' },
]
const issue = (fp: string, check: string | undefined, over: Partial<DayIssue> = {}): DayIssue => ({
  fp,
  topic: 'T',
  title: `Title ${fp}`,
  point_a: 'a',
  obstacle: 'o',
  point_b: 'b',
  options: agentOpts(),
  first_seen: '2026-11-04',
  ...(check ? { check } : {}),
  ...over,
})
const chk = (id: string, status: DayCheck['status'], connection?: string): DayCheck => ({ id, label: id, status, ...(connection ? { connection } : {}) })
const conn = (id: string, state: DayConnection['state']): DayConnection => ({ id, label: id, state })

function report(checks: DayCheck[], issues: DayIssue[], connections: DayConnection[] = []) {
  return ok({ schema: 2, pass_id: RUN, started_at: '2026-11-04T05:00:00Z', state: 'complete', connections, checks, issues } as DayReport)
}
const decision = (fp: string, option_id: string): DayDecision => ({ kind: 'option', target: fp, option_id, run_id: RUN, at: '2026-11-04T06:00:00Z' })
const ids = (l: { id: string }[]) => l.map((c) => c.id)

describe('P1860 R7: the bottom list is what worked and what was skipped', () => {
  it('lists only those, in run order', () => {
    const cl = buildChecklist(buildView(report([chk('a', 'ok'), chk('bad', 'problem'), chk('b', 'ok'), chk('off', 'skipped')], [issue('bad:1', 'bad')]), []))
    expect(ids(cl.worked)).toEqual(['a', 'b'])
    expect(ids(cl.skipped)).toEqual(['off'])
    expect(cl.broken).toEqual([])
    expect(cl.noCard).toEqual([])
  })
})

describe('P1860 R7: what no card carries stands above the queue', () => {
  const checks = [chk('card', 'problem'), chk('answered', 'problem'), chk('held', 'problem'), chk('known', 'problem'), chk('spec', 'problem'), chk('later', 'problem'), chk('lost', 'problem')]
  const view = buildView(
    report(
      checks,
      ['card', 'answered', 'held', 'known', 'spec', 'later'].map((c) => issue(`${c}:1`, c, { options: mineOpts() })),
    ),
    [decision('answered:1', 'keep'), { ...decision('later:1', 'park'), run_id: '2026-11-03T05-00-00Z', at: '2026-11-03T06:00:00Z' }],
  )
  // waiting, known and owned are decided by the runner's loops; place them where buildView would
  for (const [fp, to] of [['held:1', 'waiting'], ['known:1', 'evaluated'], ['spec:1', 'owned']] as const) {
    const i = view.issues.find((x) => x.fp === fp)!
    view.issues.splice(view.issues.indexOf(i), 1)
    view[to].push(i)
  }
  // the view builder gives every card-less problem check a synthetic card; drop it to stage the defect
  view.issues = view.issues.filter((x) => x.check !== 'lost')

  it('only the check with no card anywhere is named: a card, a fold and Parked each carry theirs', () => {
    expect(view.parked.map((i) => i.fp)).toEqual(['later:1'])
    expect(ids(buildChecklist(view).noCard)).toEqual(['lost'])
  })

  it('a broken connection carries the checks it blocks, and they are not called card-less', () => {
    const r = report([chk('mail', 'not-run', 'imap'), chk('ok1', 'ok')], [], [conn('imap', 'not-connected')])
    const cl = buildChecklist(buildView(r, []))
    expect(cl.broken.map((b) => [b.connection.id, ids(b.blocked)])).toEqual([['imap', ['mail']]])
    expect(cl.noCard).toEqual([])
  })

  it('a check with its own card is not repeated under the broken connection', () => {
    const r = report([chk('mail', 'problem', 'imap')], [issue('mail:1', 'mail')], [conn('imap', 'not-connected')])
    expect(buildChecklist(buildView(r, [])).broken.map((b) => b.blocked)).toEqual([[]])
  })

  it('the view builder never leaves a failing check without a card by itself', () => {
    const r = report([chk('written', 'problem'), chk('bare', 'problem'), chk('crash', 'not-run'), chk('weird', 'unproven')], [issue('written:1', 'written')])
    expect(buildChecklist(buildView(r, [])).noCard).toEqual([])
  })

  it('a healthy connection never explains a failing check: it stays visible as a defect', () => {
    const v = { checks: [{ id: 'k', label: 'k', status: 'problem', covered_by: 'healthy' }], connections: [{ id: 'healthy', label: 'h', state: 'ok' }], issues: [], parked: [], waiting: [], owned: [], evaluated: [] } as unknown as Parameters<typeof buildChecklist>[0]
    expect(ids(buildChecklist(v).noCard)).toEqual(['k'])
  })
})

describe('P1860 R2: groups of the agent card', () => {
  const rows = (...list: DayIssue[]) => buildView(report([...new Set(list.map((i) => i.check as string))].map((id) => chk(id, 'problem')), list), []).issues
  const checks = [{ id: 'money', label: 'Budgets' }, { id: 'keys', label: 'Access keys' }]

  it('rows of one check share a heading with its name; a row on its own has none and comes first', () => {
    const g = agentGroups(rows(issue('money:a', 'money'), issue('money:b', 'money'), issue('solo:a', 'solo')), checks)
    expect(g.map((x) => [x.heading, x.rows.map((r) => r.fp)])).toEqual([
      [undefined, ['solo:a']],
      ['Budgets', ['money:a', 'money:b']],
    ])
  })
  it('one cause across two checks is one group, named by the cause', () => {
    const g = agentGroups(rows(issue('money:a', 'money', { cause: 'key:test-spend' }), issue('keys:a', 'keys', { cause: 'key:test-spend' })), checks)
    expect(g.map((x) => [x.heading, x.rows.length])).toEqual([['Same cause: test spend', 2]])
  })
  it('a different cause on the same check is not merged', () => {
    const g = agentGroups(rows(issue('money:a', 'money', { cause: 'one' }), issue('money:b', 'money', { cause: 'two' })), checks)
    expect(g.map((x) => x.rows.length)).toEqual([1, 1])
  })
})
