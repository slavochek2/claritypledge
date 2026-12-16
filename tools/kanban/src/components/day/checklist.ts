// P1860 R7: what the Day page says about the run's checks, outside the cards. Passing and skipped
// checks are the bottom list. What no card carries sits above the queue: a broken connection with the
// checks it blocks, and a failing check that has no card at all. Everything else is on a card, in the
// agent card or under Parked, and is not repeated here. No React, no clock (day-checklist.test.ts).

import { agentRows, connectionBroken, type CheckView, type ConnectionView, type DayView, type IssueView } from '../../lib/day'

export interface Checklist {
  /** broken connections, each with the checks that wait on it */
  broken: { connection: ConnectionView; blocked: CheckView[] }[]
  /** a failing check with no card anywhere and no broken connection to explain it: a defect, shown as one */
  noCard: CheckView[]
  worked: CheckView[]
  skipped: CheckView[]
}

export function buildChecklist(view: DayView): Checklist {
  const carried = new Set([...view.issues, ...view.parked, ...view.waiting, ...view.owned, ...view.evaluated].map((i) => i.check))
  const broken = view.connections.filter((c) => connectionBroken(c.state)).map((connection) => ({ connection, blocked: [] as CheckView[] }))
  const noCard: CheckView[] = []
  for (const check of view.checks) {
    if (check.status === 'ok' || check.status === 'skipped' || carried.has(check.id)) continue
    // only a connection that is actually broken can explain it: anything else would hide the check
    const via = broken.find((b) => b.connection.id === check.covered_by || b.connection.id === check.connection)
    if (via) via.blocked.push(check)
    else noCard.push(check)
  }
  return {
    broken,
    noCard,
    worked: view.checks.filter((c) => c.status === 'ok'),
    skipped: view.checks.filter((c) => c.status === 'skipped'),
  }
}

/** One heading of the agent card: rows with one cause, or of one check when they name no cause (R2). */
export interface AgentGroup {
  key: string
  /** absent for a row on its own */
  heading?: string
  rows: IssueView[]
}

/** The agent card's row in the list. */
export function agentRowLabel(view: DayView): string {
  const n = agentRows(view).length
  return n ? `Agent: ${n}` : 'Known and waiting'
}

export function agentGroups(rows: readonly IssueView[], checks: readonly Pick<CheckView, 'id' | 'label'>[]): AgentGroup[] {
  const groups = new Map<string, IssueView[]>()
  for (const i of rows) {
    const key = i.cause ? `cause ${i.cause}` : `check ${i.check ?? i.fp}`
    groups.set(key, [...(groups.get(key) ?? []), i])
  }
  // rows on their own first: below a heading they would read as part of its group
  const ordered = [...groups].sort((a, b) => Number(a[1].length > 1) - Number(b[1].length > 1))
  return ordered.map(([key, members]) => {
    if (members.length === 1) return { key, rows: members }
    const oneCheck = members.every((i) => i.check === members[0].check) ? checks.find((c) => c.id === members[0].check)?.label : undefined
    const cause = members[0].cause?.split(':').pop()?.replace(/[-_]+/g, ' ')
    return { key, heading: oneCheck ?? (cause ? `Same cause: ${cause}` : members[0].topic), rows: members }
  })
}
