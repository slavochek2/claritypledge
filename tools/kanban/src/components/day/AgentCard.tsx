// P1860 R1, R2: everything the founder need not answer, on ONE card. A row goes out with Start fixing
// untouched; the founder can add a note to it or park it. What nobody has to act on (known, waiting on
// work in progress, in an open spec) is folded below, so every fault of the run is reachable here.

import { useState, type ReactNode } from 'react'
import { OWN, PARK, agentRows, cardState, type DayView, type IssueView } from '../../lib/day'
import { agentGroups } from './checklist'
import { IssueAbc, IssueMore } from './IssueFacts'
import { loopNotices, noteState, waitingText } from './loops'
import { clock, shortDate } from './statusWords'

interface Props {
  view: DayView
  startedAt: string
  readOnly: boolean
  /** a first send happened on this run: the button says "Send" */
  followUp: boolean
  sent: Readonly<Record<string, string>>
  /** the option shown selected: an optimistic click, the saved answer, else the recommended one */
  selected: (issue: IssueView) => string
  draftOf: (issue: IssueView) => string
  onChoose: (issue: IssueView, optionId: string) => void
  onDraft: (issue: IssueView, text: string) => void
  onDraftBlur: (issue: IssueView) => void
  /** takes back a note, a park or the founder's own "accept" */
  onBringBack: (fp: string) => void
}


export function AgentCard(p: Props) {
  const rows = agentRows(p.view)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  // The box stays open when it loses focus: closing it would move Park away under the click.
  const [noting, setNoting] = useState<string | null>(null)
  const waitingToGo = rows.some((i) => p.selected(i) !== PARK && cardState(i, p.sent).kind !== 'sent')
  return (
    <article className="d-card d-focus d-agentcard" data-agent-card>
      <h2>{rows.length ? 'The agent takes these' : 'Known and waiting'}</h2>
      {waitingToGo && !p.readOnly && <p className="d-sub">They go out when you press {p.followUp ? 'Send' : 'Start fixing'}. Add a note or park one to change that.</p>}
      {agentGroups(rows, p.view.checks).map((g) => (
        <section key={g.key} className="d-agroup" {...(g.heading ? { 'aria-label': g.heading, 'data-agent-group': g.key } : {})}>
          {g.heading && <h3 className="d-aghead">{g.heading}</h3>}
          {g.rows.map((i) => (
            <AgentRow
              key={i.fp}
              {...p}
              issue={i}
              open={!!open[i.fp]}
              onToggle={() => setOpen((o) => ({ ...o, [i.fp]: !o[i.fp] }))}
              noting={noting === i.fp}
              onNote={() => {
                setNoting(i.fp)
                p.onChoose(i, OWN)
              }}
            />
          ))}
        </section>
      ))}
      <Fold name="known" title="Known, nothing to do" rows={p.view.evaluated} text={knownText} action={(i) => (i.loop?.evaluated?.by_founder && !p.readOnly ? { label: 'Bring back', run: () => p.onBringBack(i.fp) } : undefined)} />
      <Fold name="waiting" title="Waiting on work in progress" rows={p.view.waiting} text={(i) => waitingText(i.loop)} />
      <Fold name="owned" title="In an open spec" rows={p.view.owned} text={(i) => i.loop?.owner?.label ?? ''} />
    </article>
  )
}

/** Who concluded it, why, and until when. */
function knownText(i: IssueView): string {
  const ev = i.loop?.evaluated
  if (!ev) return ''
  const until = `until ${shortDate(ev.expires)}`
  if (ev.by_founder) return `${ev.cause[0].toUpperCase()}${ev.cause.slice(1)} on ${shortDate(ev.at)}, ${until}`
  return `Agent, ${shortDate(ev.at)}: ${ev.verdict === 'false' ? 'false alarm' : ev.verdict}, ${ev.cause}, ${until}`
}

function rowWord(p: Props, issue: IssueView): { word: string; state: string } {
  if (p.selected(issue) === PARK) return { word: 'Parked', state: 'parked' }
  const st = cardState(issue, p.sent)
  if (st.kind === 'sent') return { word: `Sent ${clock(st.at)}`, state: 'sent' }
  if (issue.decision?.option_id === OWN) return { word: '', state: 'noted' }
  if (issue.loop?.tries?.count === 1) return { word: 'Second try', state: 'agent' }
  return { word: '', state: 'agent' }
}

function AgentRow(p: Props & { issue: IssueView; open: boolean; onToggle: () => void; noting: boolean; onNote: () => void }) {
  const { issue, readOnly } = p
  const { word, state } = rowWord(p, issue)
  const parked = state === 'parked'
  const note = issue.decision?.option_id === OWN ? issue.decision.text ?? '' : ''
  const noted = noteState(issue, cardState(issue, p.sent), readOnly, p.followUp)
  // an earlier run can hold another choice: rows had every option before P1860
  const d = issue.decision
  const picked = d && d.option_id !== OWN && d.option_id !== PARK ? issue.options.find((o) => o.id === d.option_id && !o.agent)?.label : undefined
  const boxOpen = p.noting && !parked && !readOnly
  return (
    <div className={`d-arow ${parked ? 'parked' : ''}`} data-agent-row={issue.fp} data-agent-state={state}>
      <button type="button" className="d-atoggle" aria-expanded={p.open} onClick={p.onToggle}>
        <span className="d-tri">▶</span>
        <span className="d-atitle">{issue.title}</span>
        {word && <span className="d-aword">{word}</span>}
      </button>
      {picked && <p className="d-anote">You chose: {picked}</p>}
      {note && !boxOpen && (
        <p className="d-anote" data-agent-note>
          {noted?.label ?? 'Your note'}: {note}
          {/* the latest run says where rows go in the line above them, a sent one in its own word */}
          {readOnly && state !== 'sent' && noted && <span data-note-state=""> · {noted.where}</span>}
        </p>
      )}
      {boxOpen && (
        <textarea
          className="d-ftxt d-abox"
          autoFocus
          maxLength={2000}
          aria-label={`Note for the agent: ${issue.title}`}
          placeholder="Goes to the agent with this item. Ending with ? makes it a question it answers first"
          value={p.draftOf(issue)}
          onChange={(e) => p.onDraft(issue, e.target.value)}
          onBlur={() => p.onDraftBlur(issue)}
        />
      )}
      {!readOnly && (
        <div className="d-aacts">
          {parked ? (
            <button type="button" className="d-link d-tap" aria-label={`Undo park: ${issue.title}`} onClick={() => p.onBringBack(issue.fp)}>
              Undo
            </button>
          ) : (
            <>
              {!boxOpen && (
                <button type="button" className="d-link d-tap" aria-label={`${note ? 'Change note' : 'Add a note'}: ${issue.title}`} onClick={p.onNote}>
                  {note ? 'Change note' : 'Add a note'}
                </button>
              )}
              <button type="button" className="d-link d-tap" aria-label={`Park: ${issue.title}`} onClick={() => p.onChoose(issue, PARK)}>
                Park
              </button>
            </>
          )}
        </div>
      )}
      {p.open && (
        <div className="d-adetail" data-agent-detail>
          {loopNotices(issue.loop).map((n) => (
            <div className={`d-loop ${n.kind}`} key={n.kind} data-loop={n.kind}>
              {n.text}
            </div>
          ))}
          <IssueAbc issue={issue} />
          <IssueMore issue={issue} startedAt={p.startedAt} />
        </div>
      )}
    </div>
  )
}

function Fold({ name, title, rows, text, action }: { name: string; title: string; rows: IssueView[]; text: (i: IssueView) => ReactNode; action?: (i: IssueView) => { label: string; run: () => void } | undefined }) {
  const [open, setOpen] = useState(false)
  if (!rows.length) return null
  return (
    <div className="d-afold" data-agent-fold={name}>
      <button type="button" className="d-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="d-tri">▶</span>
        {title} ({rows.length})
      </button>
      {open &&
        rows.map((i) => {
          const act = action?.(i)
          return (
            <div className="d-row" key={i.fp} data-fold-row={i.fp}>
              <span className="d-tx">
                <span className="d-ptitle">{i.title}</span>
                <span className="d-w">{text(i)}</span>
              </span>
              {act && (
                <button type="button" className="d-link d-tap" aria-label={`${act.label}: ${i.title}`} onClick={act.run}>
                  {act.label}
                </button>
              )}
            </div>
          )
        })}
    </div>
  )
}

