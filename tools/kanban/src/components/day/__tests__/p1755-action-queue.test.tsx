// P1755: every failing/not-run/unproven health check is elevated into a first-class decision card
// in the main Day page deck with Give to the agent (recommended) and Park options, and clicking
// any non-passing check in the bottom checklist opens its card via onJump(fp).
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  allIssues,
  buildView,
  collect,
  parseReport,
  pendingPreselected,
  type DayCheck,
  type DayIssue,
  type DayReport,
} from '../../../lib/day'
import { buildChecklist } from '../checklist'
import { DailyReport } from '../DailyReport'
import { synthReport } from '../../../../server/__tests__/fixtures/day-fixture'

const okReport = (raw: DayReport): DayReport => {
  const p = parseReport(JSON.parse(JSON.stringify(raw)))
  if (p.kind !== 'ok') throw new Error(`fixture failed parse: ${p.kind}`)
  return p.report
}

const makeReport = (checks: DayCheck[], issues: DayIssue[] = []): DayReport =>
  okReport({
    schema: 2,
    pass_id: '2026-12-01T06-00-00Z',
    started_at: '2026-12-01T06:00:00Z',
    state: 'complete',
    connections: [],
    checks,
    issues,
  })

const noop = () => {}

describe('P1755: failing health checks become primary actionable cards', () => {
  const checks: DayCheck[] = [
    { id: 'site', label: 'Site pages', status: 'ok', detail: '8 of 8 load', group: 'Servers' },
    { id: 'video', label: 'Video uploads', status: 'skipped', detail: 'not scheduled', group: 'Video' },
    { id: 'tests', label: 'Tests', status: 'problem', detail: '3 of 412 failing', group: 'Code' },
    { id: 'scraper', label: 'Scraper sync', status: 'not-run', detail: 'timed out', group: 'Events' },
    { id: 'dbpriv', label: 'Database privileges', status: 'unproven', detail: 'no result', group: 'Security', severity: 'high' },
  ]

  it('promotes problem, not-run, and unproven checks into view.issues and never promotes ok or skipped checks', () => {
    const report = makeReport(checks)
    const view = buildView(report, [])
    const fps = view.issues.map((i) => i.fp)

    expect(fps).toContain('check:tests')
    expect(fps).toContain('check:scraper')
    expect(fps).toContain('check:dbpriv')
    expect(fps).not.toContain('check:site')
    expect(fps).not.toContain('check:video')
    expect(view.issues).toHaveLength(3)
    expect(allIssues(report).map((i) => i.fp).sort()).toEqual(['check:dbpriv', 'check:scraper', 'check:tests'])
  })

  it('attaches canonical Give to the agent (recommended) and Park options to every promoted check card', () => {
    const report = makeReport(checks)
    const view = buildView(report, [])

    for (const issue of view.issues) {
      expect(issue.options).toHaveLength(2)
      expect(issue.options[0]).toMatchObject({ id: 'agent', label: 'Give to the agent', agent: true, recommended: true })
      expect(issue.options[1]).toMatchObject({ id: 'park', label: 'Park: stop asking until I bring it back' })
      expect(issue.recommended_index).toBe(0)
    }
  })

  it('flows promoted check cards into Start fixing (collect + pendingPreselected) and respects Park', () => {
    const report = makeReport(checks)
    const view = buildView(report, [])

    expect(collect(view).issues.map((x) => x.issue.fp).sort()).toEqual(['check:dbpriv', 'check:scraper', 'check:tests'])
    expect(pendingPreselected(view).map((d) => ({ target: d.target, option_id: d.option_id })).sort((a, b) => a.target.localeCompare(b.target))).toEqual([
      { target: 'check:dbpriv', option_id: 'agent' },
      { target: 'check:scraper', option_id: 'agent' },
      { target: 'check:tests', option_id: 'agent' },
    ])

    const parked = buildView(report, [
      { kind: 'option', target: 'check:tests', option_id: 'park', run_id: report.pass_id, at: '2026-12-01T06:05:00Z' },
    ])
    expect(collect(parked).issues.map((x) => x.issue.fp)).not.toContain('check:tests')
  })

  it('renders promoted check cards inside .d-issues with Give to the agent pre-selected and no secondary AgentList', () => {
    const report = makeReport(checks)
    const view = buildView(report, [])
    const idx = view.issues.findIndex((i) => i.fp === 'check:tests')
    expect(idx).toBeGreaterThanOrEqual(0)

    const html = renderToStaticMarkup(
      <DailyReport
        report={report}
        view={view}
        readOnly={false}
        issues={view.issues}
        index={idx}
        followUp={false}
        onJump={noop}
        selected={(i) => i.decision?.option_id ?? i.options[i.recommended_index]?.id ?? ''}
        draftOf={() => ''}
        onChoose={noop}
        onDraft={noop}
        onDraftBlur={noop}
        ownFocus={0}
        onFix={noop}
        onUndoFix={noop}
        onBringBack={noop}
        sent={{}}
        statements={{ rows: [], current: -1, open: 0, onPick: noop }}
        onCards={noop}
      />,
    )

    expect(html).toContain('class="d-issues"')
    expect(html).toContain('data-issue="check:tests"')
    expect(html).toContain('Give to the agent')
    expect(html).toContain('Park: stop asking until I bring it back')
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="agent"|<input[^>]*value="agent"[^>]*checked=""/)
    // No secondary AgentList accordion hiding promoted checks
    expect(html).not.toContain('data-agent-list')
    // No redundant Fit not rated badge on synthetic check cards
    expect(html).not.toContain('Fit not rated')
    // Every promoted check appears in the sidebar card list
    for (const fp of ['check:tests', 'check:scraper', 'check:dbpriv']) {
      expect(html).toContain(`data-list-card="${fp}"`)
    }
  })

  it('maps every non-passing check in the bottom checklist to its card fingerprint for onJump(fp)', () => {
    const report = okReport(synthReport())
    const view = buildView(report, [])
    const cl = buildChecklist(view, {})

    for (const row of cl.rows) {
      if (row.check.status === 'ok' || row.check.status === 'skipped') continue
      if (row.dest.kind === 'fix') continue // covered by a broken connection with its own Fix button
      expect(row.dest.kind, row.check.id).toBe('card')
      expect(row.dest.fp, row.check.id).toBeTruthy()
      expect(view.issues.some((i) => i.fp === row.dest.fp), row.check.id).toBe(true)
    }
  })

  it('attaches canonical Give to the agent (recommended) to already-written Park-only issues in buildView', () => {
    const report = makeReport(checks, [
      {
        fp: 'tests:park-only',
        topic: 'Code',
        check: 'tests',
        title: 'Legacy park-only finding',
        point_a: 'Tests red.',
        obstacle: 'Unknown.',
        point_b: 'Tests green.',
        options: [{ id: 'park', label: 'Park: stop asking until I bring it back' }],
      },
    ])
    const view = buildView(report, [])
    const card = view.issues.find((i) => i.fp === 'tests:park-only')!
    expect(card.options[0]).toMatchObject({ id: 'agent', label: 'Give to the agent', agent: true, recommended: true })
    expect(card.options[1]).toMatchObject({ id: 'park', label: 'Park: stop asking until I bring it back' })
    expect(card.recommended_index).toBe(0)
  })

  it('names Send instead of Start fixing on unsent agent cards when followUp is true', () => {
    const report = makeReport(checks)
    const view = buildView(report, [])
    const idx = view.issues.findIndex((i) => i.fp === 'check:tests')
    const html = renderToStaticMarkup(
      <DailyReport
        report={report}
        view={view}
        readOnly={false}
        issues={view.issues}
        index={idx}
        followUp
        onJump={noop}
        selected={(i) => i.options[i.recommended_index]?.id ?? ''}
        draftOf={() => ''}
        onChoose={noop}
        onDraft={noop}
        onDraftBlur={noop}
        ownFocus={0}
        onFix={noop}
        onUndoFix={noop}
        onBringBack={noop}
        sent={{}}
        statements={{ rows: [], current: -1, open: 0, onPick: noop }}
        onCards={noop}
      />,
    )
    expect(html).toContain('Goes with Send unless changed')
    expect(html).not.toContain('Goes with Start fixing')
  })
})
