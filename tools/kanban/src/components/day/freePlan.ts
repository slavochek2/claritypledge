// P1578 D: Monitoring > Supabase. Turns the report's `monitoring.supabase` into the rows the tab
// shows. A source that was not read is "not read today", never an empty (and so healthy-looking) list.

import type { DayLiveKit, DaySupabase, IssueView } from '../../lib/day'

export interface GaugeRow {
  label: string
  text: string
  pct: number
  over: boolean
  /** an open spec owns this overrun, so no card is raised for it */
  owner?: string
}

export interface Gauges {
  read: boolean
  rows: GaugeRow[]
  banner?: string
  sharedLine?: string
  testdb: { text: string; state: 'ok' | 'problem' | 'not-run'; detail?: string }
}

export interface LiveKitGauges {
  read: boolean
  plan: 'free' | 'paid'
  rows: GaugeRow[]
  resetText?: string
  planNote: string
  peak?: { text: string }
  partialWarning?: string
}

const part = (v: string, u?: string) => (u ? `${v} ${u}` : v)
const slugOf = (label: string) => label.toLowerCase().replace(/_/g, '-')
const fmtDate = (iso?: string) => {
  if (!iso) return undefined
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return undefined
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

export function supabaseGauges(sb: DaySupabase | undefined, owned: IssueView[]): Gauges {
  const td = sb?.testdb
  const testdb: Gauges['testdb'] =
    td?.collected && td.median_ms !== undefined
      ? { text: `${td.median_ms} ms${td.limit_ms !== undefined ? ` (limit ${td.limit_ms} ms)` : ''}`, state: td.state, ...(td.detail ? { detail: td.detail } : {}) }
      : { text: 'not read today', state: 'not-run' }
  if (!sb?.collected) return { read: false, rows: [], testdb }
  const rows: GaugeRow[] = []
  for (const org of sb.orgs) {
    for (const m of org.metrics) {
      // the card of a quota fault is `cp.quota:quota:<org>:<metric>`; an owned one is in `owned`
      const owner = m.over ? owned.find((i) => i.fp.startsWith('cp.quota:') && i.fp.endsWith(`:${slugOf(m.label)}`))?.loop?.owner?.ref : undefined
      rows.push({ label: m.label.replace(/_/g, ' '), text: `${part(m.used, m.used_unit)} of ${part(m.limit, m.limit_unit)}`, pct: m.pct, over: m.over, ...(owner ? { owner } : {}) })
    }
  }
  return {
    read: true,
    rows,
    banner: sb.orgs.find((o) => o.banner)?.banner,
    ...(sb.shared_org ? { sharedLine: 'Test and prod share one organisation, so one quota.' } : {}),
    testdb,
  }
}

/** P1747: Monitoring > LiveKit. Unread stays "not read today", never empty/ok. */
export function livekitGauges(lk: DayLiveKit | undefined, owned: IssueView[]): LiveKitGauges {
  const plan: 'free' | 'paid' = lk?.plan === 'paid' ? 'paid' : 'free'
  const planNote =
    plan === 'paid'
      ? 'Paid plan — usage past the included allowance is billed as overage, not a cut-off.'
      : 'Free Build plan — hard cap shared across all free projects (warns at 80%).'
  if (!lk?.collected) return { read: false, plan, rows: [], planNote }
  const rows: GaugeRow[] = lk.metrics.map((m) => {
    const owner = m.over ? owned.find((i) => i.fp === `cp.livekit:livekit:${slugOf(m.label)}`)?.loop?.owner?.ref : undefined
    return {
      label: m.label.replace(/_/g, ' '),
      text: `${part(m.used, m.used_unit)} of ${part(m.limit, m.limit_unit)}`,
      pct: m.pct,
      over: m.over,
      ...(owner ? { owner } : {}),
    }
  })
  const resetDate = fmtDate(lk.resets_on)
  return {
    read: true,
    plan,
    rows,
    ...(resetDate ? { resetText: `Resets ${resetDate}` } : {}),
    planNote,
    ...(lk.peak_concurrent ? { peak: { text: `${lk.peak_concurrent.used} of ${lk.peak_concurrent.limit} concurrent` } } : {}),
    ...(lk.partial_missing?.length ? { partialWarning: `Partial read — missing: ${lk.partial_missing.join(', ')}` } : {}),
  }
}
