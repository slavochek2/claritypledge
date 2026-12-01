import { describe, it, expect } from 'vitest'
import { buildView, parseReport, type DayReport } from '../../src/lib/day'
import { livekitGauges } from '../../src/components/day/freePlan'

/** P1747: LiveKit is a Monitoring source, read from livekit-usage-parse.py output; unread stays "not read today". */

const base = { schema: 2, pass_id: 'p-1', started_at: '2026-12-01T05:00:00Z', state: 'complete', connections: [], checks: [], issues: [] }
const LK = {
  collected: true,
  plan: 'free' as const,
  resets_on: '2027-01-01',
  reset_source: 'page' as const,
  metrics: [
    { label: 'WebRTC_Participant_Minutes', used: '4,000', used_unit: 'min', limit: '5,000', limit_unit: 'min', pct: 80, over: true, severity: 'low' as const },
    { label: 'Downstream_Data_Transfer', used: '12.5', used_unit: 'GB', limit: '50', limit_unit: 'GB', pct: 25, over: false, severity: 'ok' as const },
  ],
  peak_concurrent: { used: '18', limit: '100' },
}

const parse = (monitoring: unknown): DayReport => {
  const p = parseReport({ ...base, monitoring })
  if (p.kind !== 'ok') throw new Error('unreadable')
  return p.report
}

describe('monitoring.livekit', () => {
  it('reads both metered lines, reset date, plan, and optional peak concurrency', () => {
    const lk = parse({ livekit: LK }).monitoring?.livekit
    expect(lk?.collected).toBe(true)
    expect(lk?.plan).toBe('free')
    expect(lk?.resets_on).toBe('2027-01-01')
    expect(lk?.metrics).toHaveLength(2)
    expect(lk?.metrics[0]).toMatchObject({ label: 'WebRTC_Participant_Minutes', pct: 80, over: true, severity: 'low', used_unit: 'min' })
    expect(lk?.peak_concurrent).toEqual({ used: '18', limit: '100' })
  })

  it('drops malformed metrics and invalid reset dates, and marks partial low reads as not collected', () => {
    const lk = parse({
      livekit: {
        collected: true,
        resets_on: '2027-02-30',
        metrics: [
          { label: 'WebRTC_Participant_Minutes', used: '500', limit: '5,000', pct: 10, over: false },
          { label: 'Downstream_Data_Transfer', pct: 'bad' },
        ],
      },
    }).monitoring?.livekit
    expect(lk?.resets_on).toBeUndefined()
    expect(lk?.metrics).toHaveLength(1)
    expect(lk?.collected).toBe(false)
  })

  it('keeps collected true on a partial read when a present metric is over threshold', () => {
    const lk = parse({
      livekit: {
        collected: true,
        resets_on: '2027-01-01',
        metrics: [{ label: 'WebRTC_Participant_Minutes', used: '4,200', used_unit: 'min', limit: '5,000', limit_unit: 'min', pct: 84, over: true, severity: 'low' }],
        partial_missing: ['Downstream data transfer'],
      },
    }).monitoring?.livekit
    expect(lk?.collected).toBe(true)
    expect(lk?.partial_missing).toEqual(['Downstream data transfer'])
  })

  it('leaves monitoring.livekit undefined on reports without it', () => {
    expect(parse({ quotas: [] }).monitoring?.livekit).toBeUndefined()
  })

  it('drops unknown metric labels and duplicates so they cannot flip collected to true', () => {
    const unknownOnly = parse({
      livekit: {
        collected: true,
        metrics: [{ label: 'Unknown_Metric', used: '90', limit: '100', pct: 90, over: true }],
      },
    }).monitoring?.livekit
    expect(unknownOnly?.collected).toBe(false)
    expect(unknownOnly?.metrics).toEqual([])

    const dupes = parse({
      livekit: {
        collected: true,
        metrics: [
          { label: 'WebRTC_Participant_Minutes', used: '1,000', limit: '5,000', pct: 20, over: false },
          { label: 'WebRTC_Participant_Minutes', used: '4,500', limit: '5,000', pct: 90, over: true },
          { label: 'Downstream_Data_Transfer', used: '10', limit: '50', pct: 20, over: false },
        ],
      },
    }).monitoring?.livekit
    expect(dupes?.metrics).toHaveLength(2)
    expect(dupes?.metrics[0].pct).toBe(20)
  })
})

describe('livekitGauges', () => {
  it('formats used of limit, percentage, reset date, plan note, and informational peak concurrency', () => {
    const g = livekitGauges(parse({ livekit: LK }).monitoring?.livekit, [])
    expect(g.read).toBe(true)
    expect(g.rows[0]).toMatchObject({ label: 'WebRTC Participant Minutes', text: '4,000 min of 5,000 min', pct: 80, over: true })
    expect(g.rows[1]).toMatchObject({ label: 'Downstream Data Transfer', text: '12.5 GB of 50 GB', pct: 25, over: false })
    expect(g.resetText).toBe('Resets 1 Jan 2027')
    expect(g.peak).toEqual({ text: '18 of 100 concurrent' })
    expect(g.planNote).toMatch(/hard cap/i)
  })

  it('notes paid plan overage without treating it as a hard cap', () => {
    const g = livekitGauges(parse({ livekit: { ...LK, plan: 'paid' } }).monitoring?.livekit, [])
    expect(g.plan).toBe('paid')
    expect(g.planNote).toMatch(/overage/i)
    expect(g.planNote).not.toMatch(/hard cap/i)
  })

  it('names an owning spec on an over-limit LiveKit metric', () => {
    const r = parse({ livekit: LK })
    r.issues.push({
      fp: 'cp.livekit:livekit:webrtc-participant-minutes',
      topic: 'Calls',
      title: 'x',
      point_a: '',
      obstacle: '',
      point_b: '',
      options: [{ id: 'park', label: 'p' }],
      check: 'cp.livekit',
    })
    r.checks.push({ id: 'cp.livekit', label: 'LiveKit monthly usage', status: 'problem' })
    r.loops = { resolved: [], cards: { 'cp.livekit:livekit:webrtc-participant-minutes': { owner: { kind: 'spec', ref: 'P1750', label: 'P1750', state: 'live' }, suppressed: true } } }
    const view = buildView(r, [], [])
    const g = livekitGauges(r.monitoring?.livekit, view.owned)
    expect(g.rows[0].owner).toBe('P1750')
    expect(g.rows[1].owner).toBeUndefined()
  })

  it('reports unread when absent or collected is false and omits plan claim', () => {
    const undef = livekitGauges(undefined, [])
    expect(undef.read).toBe(false)
    expect(undef.planNote).toBeUndefined()
    const unread = livekitGauges({ collected: false, metrics: [] }, [])
    expect(unread.read).toBe(false)
    expect(unread.planNote).toBeUndefined()
  })
})
