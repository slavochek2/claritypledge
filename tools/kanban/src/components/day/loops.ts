// P1578: the words a card says about its send history and its owner. Plain text, one place.

import { OWN, type CardState, type DayLoop, type IssueView } from '../../lib/day'
import { clock, shortDate } from './statusWords'

const day = (iso: string) => iso.slice(0, 10)
const ago = (n: number | undefined) => (n === undefined ? '' : n === 0 ? 'today' : n === 1 ? '1 day ago' : `${n} days ago`)

/** Lines for the top of a card, most important first. Empty when the runner found nothing out. */
export function loopNotices(loop: DayLoop | undefined): { kind: 'escalated' | 'sent' | 'owner' | 'evaluated'; text: string }[] {
  if (!loop) return []
  const out: { kind: 'escalated' | 'sent' | 'owner' | 'evaluated'; text: string }[] = []
  const o = loop.owner
  if (loop.escalated && o) {
    out.push({
      kind: 'escalated',
      text: loop.escalated.why === 'gone' ? `The in-flight work (${o.label}) is gone. What now?` : `This in-flight work (${o.label}) has not moved in ${loop.escalated.days ?? o.idle_days ?? 'several'} days. What now?`,
    })
  }
  const ev = loop.evaluated
  if (ev && !ev.hidden) {
    const why = { expired: 'the record has expired', worse: 'the reading is worse than the record allows', unmeasurable: 'the reading could not be measured', 'fixed-returned': 'it was marked fixed and is reported again', 'owner-moved': 'the in-flight work on it stopped moving', changed: 'the facts changed', 'needs-you': 'it needs you' }[ev.why_shown ?? 'expired']
    out.push({ kind: 'evaluated', text: `Earlier verdict: ${ev.verdict}, ${ev.cause} (${day(ev.at)}), shown because ${why}.` })
  }
  // P1860 R4: the new question says why it is asked, in place of the last send
  if (loop.tries?.ask) {
    out.push({ kind: 'sent', text: `Tried ${loop.tries.count} times in 30 days, and it is back.` })
  } else if (loop.sent) {
    // P1860 R3: `attempts` counts sends under the label; `tries` counts those for this same problem
    const times = loop.tries?.count ?? loop.sent.attempts ?? 1
    const n = times > 1 ? `, ${times} times` : ''
    out.push({ kind: 'sent', text: loop.sent.outcome === 'still-open' && loop.tries?.count === 0 ? `Agent last sent ${day(loop.sent.at)}, for an earlier problem of this kind.` : loop.sent.outcome === 'still-open' ? `Agent sent ${day(loop.sent.at)}${n}, not fixed.` : `Sent ${day(loop.sent.at)}, the agent never started.` })
  }
  if (o && !loop.escalated) {
    const bits = [o.unshipped ? 'a fix exists and has not shipped' : '', o.since ? `since ${o.since}` : '', o.last_commit_at ? `last commit ${ago(o.idle_days)}` : ''].filter(Boolean)
    out.push({ kind: 'owner', text: `Owned by ${o.label}${bits.length ? ` (${bits.join(', ')})` : ''}${o.state === 'stale' ? `. No commit in ${o.idle_days} days.` : ''}` })
  }
  return out
}

/** The one line of a collapsed waiting row. */
export function waitingText(loop: DayLoop | undefined): string {
  const o = loop?.owner
  return o ? `Waiting on ${o.label}${o.last_commit_at ? `, last commit ${ago(o.idle_days)}` : ''}` : 'Waiting'
}

/**
 * P1707 round 2: a typed note (or question) on this run says so, and says where it goes: to the
 * fixing agent with the next press of the bottom button (its own word: "Start fixing" before the
 * first send, "Send" after), or that it already went. Option picks keep "Your answer" / "You chose".
 */
export interface NoteState {
  label: 'Your note' | 'Your question'
  where: string
}
export function noteState(issue: IssueView, st: CardState, readOnly: boolean, followUp: boolean): NoteState | null {
  const d = issue.decision
  if (d?.option_id !== OWN || !d.text?.trim()) return null
  const label = d.is_question || d.text.trim().endsWith('?') ? 'Your question' : 'Your note'
  if (st.kind === 'sent') return { label, where: `Sent to the fixing agent on ${shortDate(st.at)}, ${clock(st.at)}` }
  // P1707 round 3: an earlier run is read-only, so there is no button to press from it
  if (readOnly) return { label, where: 'Not sent from this day' }
  return { label, where: `Goes to the fixing agent when you press ${followUp ? 'Send' : 'Start fixing'}` }
}
