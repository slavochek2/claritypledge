import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildView, parseReport, type DayReport } from '../../../lib/day'
import { livekitGauges } from '../freePlan'
import { LiveKit, MonitoringTab } from '../MonitoringTab'

const base = { schema: 2, pass_id: 'p-1', started_at: '2026-12-01T05:00:00Z', state: 'complete', connections: [], checks: [], issues: [] }

const reportWith = (monitoring: unknown): DayReport => {
  const p = parseReport({ ...base, monitoring })
  if (p.kind !== 'ok') throw new Error('unreadable')
  return p.report
}

describe('P1747 MonitoringTab LiveKit source', () => {
  it('renders LiveKit overview button and detail lines with reset date and peak concurrency', () => {
    const report = reportWith({
      livekit: {
        collected: true,
        plan: 'free',
        resets_on: '2027-01-01',
        reset_source: 'page',
        metrics: [
          { label: 'WebRTC_Participant_Minutes', used: '4,000', used_unit: 'min', limit: '5,000', limit_unit: 'min', pct: 80, over: true, severity: 'low' },
          { label: 'Downstream_Data_Transfer', used: '10', used_unit: 'GB', limit: '50', limit_unit: 'GB', pct: 20, over: false, severity: 'ok' },
        ],
        peak_concurrent: { used: '22', limit: '100' },
      },
    })
    const view = buildView(report, [], [])
    const tabHtml = renderToStaticMarkup(<MonitoringTab report={report} view={view} readOnly onRaise={async () => null} onUndoRaise={() => {}} />)
    expect(tabHtml).toContain('data-src="livekit"')
    expect(tabHtml).toContain('LiveKit')
    expect(tabHtml).toContain('80%')
    expect(tabHtml).toContain('resets 1 Jan 2027')

    const detailHtml = renderToStaticMarkup(<LiveKit g={livekitGauges(report.monitoring?.livekit, view.owned)} />)
    expect(detailHtml).toContain('WebRTC Participant Minutes')
    expect(detailHtml).toContain('4,000 min of 5,000 min')
    expect(detailHtml).toContain('Downstream Data Transfer')
    expect(detailHtml).toContain('10 GB of 50 GB')
    expect(detailHtml).toContain('over the 80% warning line')
    expect(detailHtml).toContain('Peak concurrent connections')
    expect(detailHtml).toContain('22 of 100 concurrent (informational)')
    expect(detailHtml).toContain('Resets 1 Jan 2027')
  })

  it('shows "not read today" when LiveKit monitoring is absent or unread', () => {
    const report = reportWith({ quotas: [] })
    const view = buildView(report, [], [])
    const tabHtml = renderToStaticMarkup(<MonitoringTab report={report} view={view} readOnly onRaise={async () => null} onUndoRaise={() => {}} />)
    expect(tabHtml).toContain('data-src="livekit"')
    expect(tabHtml).toContain('not read today')

    const detailHtml = renderToStaticMarkup(<LiveKit g={livekitGauges(report.monitoring?.livekit, view.owned)} />)
    expect(detailHtml).toContain('data-livekit-unread')
    expect(detailHtml).toContain('not read today')
  })

  it('labels paid-plan >=100% as billed overage rather than hard-cap warning', () => {
    const report = reportWith({
      livekit: {
        collected: true,
        plan: 'paid',
        resets_on: '2027-01-01',
        metrics: [
          { label: 'WebRTC_Participant_Minutes', used: '165,000', used_unit: 'min', limit: '150,000', limit_unit: 'min', pct: 110, over: true, severity: 'low' },
          { label: 'Downstream_Data_Transfer', used: '40', used_unit: 'GB', limit: '250', limit_unit: 'GB', pct: 16, over: false, severity: 'ok' },
        ],
      },
    })
    const detailHtml = renderToStaticMarkup(<LiveKit g={livekitGauges(report.monitoring?.livekit, [])} />)
    expect(detailHtml).toContain('billed overage')
    expect(detailHtml).toContain('not a cut-off')
  })
})
