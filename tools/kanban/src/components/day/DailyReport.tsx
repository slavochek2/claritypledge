// P1399: Daily report — the Status panel (connections, new people, every check) and the Issues
// flow, one card at a time. Paging lives in the shell's bottom bar; this file renders and
// reports clicks.
// P1468: this is the ONE layout of the queue — the status line, the list and the agent panel sit
// around whichever item is open, a card or a statement (the statement card is passed in), so moving
// from a card into the statements never moves the page.

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { AgentCard } from './AgentCard'
import { IssueAbc, IssueMore } from './IssueFacts'
import { loopNotices } from './loops'
import { OWN, cardState, hasAgentCard, isAnswered, isInsightCard, daysOpen, type CardState, type CheckView, type ConnectionView, type DayReport, type DayView, type IssueView } from '../../lib/day'
import { CheckRow, StatusIcon } from './status'
import { connectionStatus, listSummary, shortDate } from './statusWords'
import { safeUrl, type CarriedNoteView } from './api'
import { NewPeople } from './People'
import { agentRowLabel, buildChecklist, type Checklist as ChecklistT } from './checklist'
import { ListPane, type ListRow } from './ListPane'

interface Props {
  report: DayReport
  view: DayView
  readOnly: boolean
  /** the founder's own cards: the pager walks these, then the agent card, then the statements (P1860) */
  issues: IssueView[]
  index: number
  /** true after a first send on the latest run, so note/carried copy names "Send" instead of "Start fixing" */
  followUp?: boolean
  /** open the founder card with this fingerprint */
  onJump: (fp: string) => void
  /** P1860: the agent card is the open item */
  agentOpen: boolean
  onAgent: () => void
  /** the option shown selected ('' = none): optimistic click, the custom answer, the written decision, else the recommended one */
  selected: (issue: IssueView) => string
  draftOf: (issue: IssueView) => string
  onChoose: (issue: IssueView, optionId: string) => void
  onDraft: (issue: IssueView, text: string) => void
  onDraftBlur: (issue: IssueView) => void
  /** bumped each time the custom answer is picked: focus its box */
  ownFocus: number
  onFix: (c: ConnectionView) => void
  onUndoFix: (c: ConnectionView) => void
  onBringBack: (fp: string) => void
  /** P1432: each item key sent from this run → when it was first sent (started / pending launches) */
  sent: Readonly<Record<string, string>>
  /** P1468: the statements, as rows of the same list under the `Stories` divider */
  statements: StatementRows
  /** P1468: the open statement's card — rendered where the card goes; absent = a card is open */
  statement?: ReactNode
  /** P1468: under the open statement, after the agent panel (earlier stories) */
  afterStatement?: ReactNode
  /** P1468: show the card view (the parked row, clicked while a statement is open) */
  onCards: () => void
  /** P1707: notes of earlier runs that Start fixing also sends */
  carried?: CarriedNoteView[]
}

/** P1468: the statement half of the one list */
export interface StatementRows {
  rows: ListRow[]
  /** the open statement, or -1 when a card is open */
  current: number
  /** statements with neither a position nor a story */
  open: number
  onPick: (k: number) => void
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** "09:14" in the founder's local time. */
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

// ---------------------------------------------------------------------------------------
// P1432: every card says its state — on the card, and in the list above it.

/** The card's state line. An earlier run is read-only, so it says what was decided ON it. */
function stateText(st: CardState, readOnly: boolean, followUp: boolean): string {
  switch (st.kind) {
    case 'sent':
      return `Sent ${clock(st.at)}`
    case 'answered':
      return readOnly ? `Answered on this run · ${clock(st.at)}` : `Your answer · saved ${clock(st.at)}`
    case 'before':
      // P1463: a re-reported card is not done — it leads with that, not with the old answer
      return `Back again · you answered on ${shortDate(st.at)}: ${st.label}`
    case 'agent':
      return readOnly ? 'Not answered on this run' : followUp ? 'Goes with Send unless changed' : 'Goes with Start fixing unless changed'
    case 'open':
      return readOnly ? 'Not answered on this run' : st.recommended ? `Not answered yet · recommended: ${st.recommended}` : 'Not answered yet'
  }
}

/** The list's one word per card. */
const STATE_WORD: Record<CardState['kind'], string> = {
  sent: 'Sent',
  answered: 'Answered',
  before: 'Back again',
  agent: 'Agent',
  open: 'Not answered',
}
const isDone = isAnswered

function StateLine({ st, readOnly, followUp, note }: { st: CardState; readOnly: boolean; followUp: boolean; note?: NoteState | null }) {
  return (
    <div className={`d-state ${isDone(st) ? 'done' : st.kind}`} data-state={st.kind} {...(st.kind === 'before' ? { 'data-answered-before': '' } : {})} {...(note ? { 'data-note-state': '' } : {})}>
      <span className="d-sdot" aria-hidden="true">
        {isDone(st) ? '✓' : ''}
      </span>
      <span>{note ? `${note.label} · ${note.where}` : stateText(st, readOnly, followUp)}</span>
    </div>
  )
}

/**
 * P1707 round 2: a typed note (or question) on this run says so, and says where it goes: to the
 * fixing agent with the next press of the bottom button (its own word: "Start fixing" before the
 * first send, "Send" after), or that it already went. Option picks keep "Your answer" / "You chose".
 */
interface NoteState {
  label: 'Your note' | 'Your question'
  where: string
}
function noteState(issue: IssueView, st: CardState, readOnly: boolean, followUp: boolean): NoteState | null {
  const d = issue.decision
  if (d?.option_id !== OWN || !d.text?.trim()) return null
  const label = d.is_question || d.text.trim().endsWith('?') ? 'Your question' : 'Your note'
  if (st.kind === 'sent') return { label, where: `Sent to the fixing agent on ${shortDate(st.at)}, ${clock(st.at)}` }
  // P1707 round 3: an earlier run is read-only, so there is no button to press from it
  if (readOnly) return { label, where: 'Not sent from this day' }
  return { label, where: `Goes to the fixing agent when you press ${followUp ? 'Send' : 'Start fixing'}` }
}

/** P1468: the list shows when the queue holds two rows or more (cards, the agent card, the parked row, statements). */
const listShown = (cards: number, agent: boolean, parked: number, statements: number) => cards + (agent ? 1 : 0) + (parked > 0 ? 1 : 0) + statements >= 2

/**
 * Every card of the set the pager walks, with its state (P1432); beside the card on a wide area
 * (P1435). Parked cards live outside the pager, so they are one row that opens the Parked section.
 * P1468: the statements follow under a `Stories` divider — one list, whichever item is open.
 */
function CardList(p: { issues: IssueView[]; index: number; cardOpen: boolean; sent: Props['sent']; agent?: { label: string; current: boolean; onClick: () => void }; parked: number; onJump: (fp: string) => void; onParked: () => void; statements: StatementRows }) {
  const states = p.issues.map((i) => cardState(i, p.sent))
  // P1673: a weekly insight is listed first but is not one of the day's cards: it does not count in the totals
  const need = states.filter((st, k) => !isDone(st) && !isInsightCard(p.issues[k])).length
  return (
    <ListPane
      label="Cards and stories"
      rows={p.issues.map((i, k) => ({
        key: i.fp,
        title: i.title,
        // P1707 round 2: an answered insight is ticked like any answered card (its answer is sent to the agent)
        done: isDone(states[k]),
        kind: states[k].kind,
        // P1463: a done row's ✓ already says it — the word is only for what is not done
        word: isInsightCard(i) ? 'Insight' : isDone(states[k]) ? '' : STATE_WORD[states[k].kind],
        attrs: { 'data-list-card': i.fp, 'data-list-state': states[k].kind },
      }))}
      current={p.cardOpen ? Math.min(p.index, p.issues.length - 1) : -1}
      summary={listSummary(need + p.statements.open, p.issues.filter((i) => !isInsightCard(i)).length + p.statements.rows.length)}
      onPick={(k) => p.onJump(p.issues[k].fp)}
      extras={[
        ...(p.agent ? [{ key: 'agent', mark: '⚙', title: p.agent.label, word: '', current: p.agent.current, attrs: { 'data-list-agent': '' }, onClick: p.agent.onClick }] : []),
        ...(p.parked > 0 ? [{ key: 'parked', title: `${p.parked} parked`, word: 'Parked', attrs: { 'data-list-parked': '' }, onClick: p.onParked }] : []),
      ]}
      section={p.statements.rows.length ? { label: 'Stories', rows: p.statements.rows, current: p.statements.current, onPick: p.statements.onPick } : undefined}
    />
  )
}

export function DailyReport(p: Props) {
  const { view, readOnly } = p
  // P1609: the checklist is one summary line under the cards, folded by default; that line is its only toggle.
  const [statusOpen, setStatusOpen] = useState(false)
  const [peopleOpen, setPeopleOpen] = useState(false)
  const [parkedOpen, setParkedOpen] = useState(false)
  const [carriedOpen, setCarriedOpen] = useState(false)
  const parkedRef = useRef<HTMLDivElement>(null)
  // P1468: the parked row asks for Parked — scrolled to once it has rendered (from a statement, the
  // card view and its Parked section mount in the same commit)
  const [parkedAsk, setParkedAsk] = useState(0)
  useEffect(() => {
    if (parkedAsk) parkedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [parkedAsk])
  const agent = hasAgentCard(view)
  const cardList = listShown(p.issues.length, agent, view.parked.length, p.statements.rows.length)
  const checklist = buildChecklist(view)
  const openParked = () => {
    if (p.statement) p.onCards()
    setParkedOpen(true)
    setParkedAsk((n) => n + 1)
  }

  return (
    // P1609: the checklist sits full-width below the cards, so working a card never needs a scroll up
    <div className="d-rgrid collapsed">
      <NoCardBox checklist={checklist} readOnly={readOnly} onFix={p.onFix} onUndoFix={p.onUndoFix} />
      <section className="d-issues" aria-label="Issues">
        <div className={cardList ? 'd-md' : 'd-md d-single'}>
          {cardList && (
            <CardList
              issues={p.issues}
              index={p.index}
              cardOpen={!p.statement && !p.agentOpen}
              sent={p.sent}
              agent={agent ? { label: agentRowLabel(view), current: p.agentOpen, onClick: p.onAgent } : undefined}
              parked={view.parked.length}
              onJump={p.onJump}
              statements={p.statements}
              onParked={openParked}
            />
          )}
          {/* P1468: the open item, in one box (review F2: no narrower column for a statement) */}
          <div className="d-mdmain">
            {p.statement ??
              (p.agentOpen ? (
                <AgentCard
                  view={view}
                  startedAt={p.report.started_at}
                  readOnly={readOnly}
                  followUp={!!p.followUp}
                  sent={p.sent}
                  selected={p.selected}
                  draftOf={p.draftOf}
                  onChoose={p.onChoose}
                  onDraft={p.onDraft}
                  onDraftBlur={p.onDraftBlur}
                  onBringBack={p.onBringBack}
                />
              ) : (
                <IssueCard {...p} />
              ))}
            {!readOnly && <CarriedNotes notes={p.carried ?? []} open={carriedOpen} setOpen={setCarriedOpen} followUp={!!p.followUp} />}
            {p.statement && p.afterStatement}
            {/* every founder card parked: there is no card view to open, so Parked sits under the statement (Codex re-review).
                Bring back from there asks for the card view, as the parked row does, so the returned card opens (review) */}
            {(!p.statement || !p.issues.length) && (
              <Parked
                view={view}
                readOnly={readOnly}
                onBringBack={(fp) => {
                  if (p.statement) p.onCards()
                  p.onBringBack(fp)
                }}
                open={parkedOpen}
                setOpen={setParkedOpen}
                boxRef={parkedRef}
              />
            )}
          </div>
        </div>
      </section>
      <Checklist
        checklist={checklist}
        report={p.report}
        open={statusOpen}
        onToggle={() => setStatusOpen((o) => !o)}
        peopleOpen={peopleOpen}
        onPeople={() => setPeopleOpen((o) => !o)}
      />
      {peopleOpen && (
        <div className="d-card d-peoplebox" data-people-box>
          <NewPeople people={p.report.people} />
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------
// Checklist

function unpushed(report: DayReport) {
  const n = report.unpushed_commits
  return typeof n === 'number' && n > 0 ? plural(n, 'unpushed commit') : null
}

/**
 * P1860 R7: what no card carries, above the queue because it is not just "worked": a broken connection
 * with its Fix and the checks it blocks, and a failing check that has no card (a defect of the board).
 */
function NoCardBox({ checklist: cl, readOnly, onFix, onUndoFix }: { checklist: ChecklistT; readOnly: boolean; onFix: (c: ConnectionView) => void; onUndoFix: (c: ConnectionView) => void }) {
  // on a phone the box is one line until it is opened, so the open card stays on the first screen;
  // wider, the line is not shown and the rows always are (day.css)
  const [open, setOpen] = useState(false)
  if (!cl.broken.length && !cl.noCard.length) return null
  const names = [...cl.broken.map((b) => b.connection.label), ...cl.noCard.map((x) => x.label)]
  return (
    <section className={`d-spanel open d-nocard${open ? ' shown' : ''}`} aria-label="Needs attention" data-no-card-box>
      <button type="button" className="d-fold d-nctog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="d-tri">▶</span>
        <span>Not working: {names.join(', ')}</span>
      </button>
      {cl.broken.map(({ connection: c, blocked }) => (
        <div key={c.id} data-fail={`c:${c.id}`}>
          <ConnectionRow c={c} blocked={blocked} readOnly={readOnly} onFix={onFix} onUndo={onUndoFix} />
        </div>
      ))}
      {cl.noCard.map((check) => (
        <CheckRow key={check.id} c={check} extra=" · No card: report this" />
      ))}
    </section>
  )
}

/**
 * P1860 R7: the bottom list is what worked, then what was skipped and why. The line is the one
 * toggle; new people and unpushed commits are chips on it.
 */
function Checklist(p: { checklist: ChecklistT; report: DayReport; open: boolean; onToggle: () => void; peopleOpen: boolean; onPeople: () => void }) {
  const { checklist: cl, report } = p
  const newPeople = report.people?.length ?? 0
  const rows = cl.worked.length + cl.skipped.length
  if (!rows && !newPeople && !unpushed(report)) return null
  return (
    <div className="d-checklist">
      <div className="d-sline" data-status-line>
        {rows > 0 && (
          <button type="button" className="d-slt wrap" aria-expanded={p.open} data-status-toggle onClick={p.onToggle}>
            <span className="d-tri">▶</span>
            <span>{cl.worked.length ? `${plural(cl.worked.length, 'check')} worked` : `${plural(cl.skipped.length, 'check')} skipped`}</span>
          </button>
        )}
        <span className="d-sgap" />
        {newPeople > 0 && (
          <button type="button" className="d-chip" aria-expanded={p.peopleOpen} data-people-chip onClick={p.onPeople}>
            {`${newPeople} new ${newPeople === 1 ? 'person' : 'people'}`}
          </button>
        )}
        {unpushed(report) && <span className="d-chip">{unpushed(report)}</span>}
      </div>
      {p.open && (
        <aside className="d-status" aria-label="Checks that worked">
          <div className="d-spanel open" data-checklist>
            {cl.worked.map((c) => (
              <div key={c.id} className="d-srow d-pass" data-check={c.id}>
                <StatusIcon status="ok" />
                <span className="d-tx">{c.label}</span>
              </div>
            ))}
            {cl.skipped.map((c) => (
              <CheckRow key={c.id} c={c} />
            ))}
          </div>
        </aside>
      )}
    </div>
  )
}

function ConnectionRow({ c, blocked, readOnly, onFix, onUndo }: { c: ConnectionView; blocked: CheckView[]; readOnly: boolean; onFix: (c: ConnectionView) => void; onUndo: (c: ConnectionView) => void }) {
  const s = connectionStatus(c.state)
  const url = safeUrl(c.fix_url)
  // a queued fix has not happened yet: what waits on the connection stays named
  const notChecked = blocked.length > 0 && <span data-blocked={blocked.map((x) => x.id).join(' ')}> · Not checked: {blocked.map((x) => x.label).join(', ')}</span>
  if (c.fix_queued) {
    return (
      <div className="d-srow" data-connection={c.id}>
        <span className="d-ic dnr" aria-hidden="true">
          →
        </span>
        <span className="d-tx">
          <b>{c.label}</b>
          <span className="d-w">
            Fix in Start fixing
            {notChecked}
          </span>
          {!readOnly && (
            <span className="d-plinks">
              {url && (
                <a className="d-link sm d-tap" href={url} target="_blank" rel="noopener noreferrer">
                  Open sign-in again
                </a>
              )}
              <button type="button" className="d-link sm d-tap" onClick={() => onUndo(c)}>
                Undo
              </button>
            </span>
          )}
        </span>
      </div>
    )
  }
  return (
    <div className="d-srow" data-connection={c.id}>
      <span className={`d-ic ${s.cls}`} title={s.word}>
        <span aria-hidden="true">{s.icon}</span>
        <span className="d-sr">{s.word}</span>
      </span>
      <span className="d-tx">
        <b>{c.label}</b>
        <span className="d-w">
          {c.why ?? s.word.toLowerCase()}
          {notChecked}
        </span>
      </span>
      {!readOnly &&
        (url ? (
          <a className="d-btn xs" href={url} target="_blank" rel="noopener noreferrer" onClick={() => onFix(c)}>
            Fix
          </a>
        ) : (
          <button type="button" className="d-btn xs" onClick={() => onFix(c)}>
            Fix
          </button>
        ))}
    </div>
  )
}

// ---------------------------------------------------------------------------------------
// Issue card

const reviewLabel = (r: string) => (r === 'weekly' ? 'Weekly review' : 'Monthly review')

function IssueCard(p: Props) {
  const { report, readOnly, issues } = p
  const [moreOpen, setMoreOpen] = useState<Record<string, boolean>>({})
  /** P1463 round 3: answered cards the founder asked to see in full again (Change) */
  const [reopened, setReopened] = useState<Record<string, boolean>>({})
  /**
   * Whether the card was already answered when the founder arrived on it. Only such a card is
   * folded — a pick made here must never fold the card away under the cursor.
   */
  const arrival = useRef<{ fp: string; done: boolean } | null>(null)
  const focusRef = useRef<HTMLTextAreaElement | null>(null)
  const issue = issues[Math.min(p.index, issues.length - 1)]
  const sel = issue ? p.selected(issue) : null

  // Focus the custom answer's box only when it is picked — never when paging lands here.
  useEffect(() => {
    if (p.ownFocus) focusRef.current?.focus({ preventScroll: true })
  }, [p.ownFocus])

  if (!issue) {
    return (
      <>
        <div className="d-card d-row">
          <span className="d-ic ok">✓</span>
          <b>No issues today</b>
        </div>
      </>
    )
  }

  const days = daysOpen(issue.first_seen, report.started_at)
  const st = cardState(issue, p.sent)
  const note = noteState(issue, st, readOnly, !!p.followUp)
  if (arrival.current?.fp !== issue.fp) arrival.current = { fp: issue.fp, done: isDone(st) }
  const folded = arrival.current.done && isDone(st) && !reopened[issue.fp]
  const more = !!moreOpen[issue.fp]
  const name = `opt-${issue.fp}`
  const fit = issue.recommendation_confidence
  const fitRated = typeof fit === 'number'
  // A saved custom answer shows on an earlier (read-only) run too, as text.
  const ownText = p.draftOf(issue)
  const showOwnRow = !readOnly || issue.decision?.option_id === OWN

  const option = (value: string, inner: ReactNode, n?: number, below?: ReactNode) => (
    <div className="d-opt" key={value} data-option={value}>
      <label className="d-optrow">
        {readOnly && <span className={`d-rodot ${sel === value ? 'on' : ''}`} aria-hidden="true" />}
        <input
          type="radio"
          name={name}
          value={value}
          checked={sel === value}
          disabled={readOnly}
          onChange={() => p.onChoose(issue, value)}
          // Clicking the answer that is already selected is no change event; it still accepts it
          // (the last card has no Next). `sel` is the value before this click.
          onClick={() => {
            if (sel === value && value !== OWN && !issue.decision) p.onChoose(issue, value)
          }}
        />
        <span className="d-obody">{inner}</span>
        {n !== undefined && n <= 9 && !readOnly && (
          <kbd className="d-key" aria-hidden="true">
            {n}
          </kbd>
        )}
      </label>
      {below}
    </div>
  )

  const ownBox =
    sel === OWN ? (
      readOnly ? (
        <div className="d-ownro" data-own-text>
          {ownText}
        </div>
      ) : (
        <textarea
          ref={focusRef}
          className="d-ftxt"
          maxLength={2000}
          aria-label="Your answer or question"
          // P1707: every note is sent to the agent, insight cards included
          placeholder="Ending with ? makes it a question the agent answers first"
          value={ownText}
          onChange={(e) => p.onDraft(issue, e.target.value)}
          onBlur={() => p.onDraftBlur(issue)}
        />
      )
    ) : null

  const head = (
    <div className="d-ihead">
      {/* P1463 round 3: the title says what it is about — the topic word only restated it */}
      <span className="d-topic">
        {issue.review && <span className="d-runbadge sm">{reviewLabel(issue.review)}</span>}
        {issue.insight_key && <span className="d-runbadge sm" data-insight-tag>Weekly insight</span>}
      </span>
      <span className="d-pills">
        {issue.came_back && <span className="d-back">Came back</span>}
        {/* a checked cause is the normal case: only the exception is worth a label */}
        {issue.evidence === 'unverified' && <span className="d-cause">Cause suspected</span>}
        {issue.urgent && <span className="d-pill urg">Urgent</span>}
        {issue.important && <span className="d-pill imp">Important</span>}
        {days ? <span className="d-age">{plural(days, 'day')} open</span> : null}
      </span>
    </div>
  )

  if (folded) {
    // P1463 round 3: an answered card is its answer — the reasoning is one click away
    const chosen = issue.decision?.option_id === OWN ? ownText || 'Your answer' : (issue.options.find((o) => o.id === issue.decision?.option_id)?.label ?? 'Your answer')
    return (
      <article className="d-card d-focus d-folded" data-issue={issue.fp} data-folded>
        {head}
        <StateLine st={st} readOnly={readOnly} followUp={!!p.followUp} note={note} />
        <h2>{issue.title}</h2>
        <div className="d-chose" data-chosen>
          <span>
            {note ? `${note.label}: ` : 'You chose: '}
            {/* P1707 round 3: a typed note keeps its lines and wraps a long word, like the saved-answer box */}
            <b {...(note ? { className: 'd-chose-note' } : {})}>{chosen}</b>
          </span>
          <button type="button" className="d-link d-tap" onClick={() => setReopened((r) => ({ ...r, [issue.fp]: true }))}>
            {readOnly ? 'Show the card' : 'Change'}
          </button>
        </div>
      </article>
    )
  }

  return (
    <>
      <article className="d-card d-focus" data-issue={issue.fp}>
        {head}
        <StateLine st={st} readOnly={readOnly} followUp={!!p.followUp} note={note} />
        {loopNotices(issue.loop).map((n) => (
          <div className={`d-loop ${n.kind}`} key={n.kind} data-loop={n.kind}>
            {n.text}
          </div>
        ))}
        <h2>{issue.title}</h2>
        <IssueAbc issue={issue} />
        <button type="button" className="d-morebtn" aria-expanded={more} onClick={() => setMoreOpen((m) => ({ ...m, [issue.fp]: !more }))}>
          <span className="d-tri">▶</span>More info
        </button>
        {more && <IssueMore issue={issue} startedAt={report.started_at} />}
        <div className={`d-opts ${readOnly ? 'ro' : ''}`} role="radiogroup" aria-label="Options">
          {issue.options.map((o, i) =>
            option(
              o.id,
              <>
                <span className="d-l">{o.label}</span>
                {/* P1707 / P1755: neither weekly insights nor synthesised check cards compute a fit score */}
                {i === issue.recommended_index && (isInsightCard(issue) || (issue.synthetic && !fitRated)) && <span className="d-rec">Recommended</span>}
                {i === issue.recommended_index && !isInsightCard(issue) && !(issue.synthetic && !fitRated) && (
                  <span className={`d-rec ${fitRated ? '' : 'dim'}`} title="Fit: how likely this fixes the real cause without breaking something else">
                    {fitRated ? `Recommended · Fit ${fit}%` : 'Recommended · Fit not rated'}
                  </span>
                )}
                {i === issue.recommended_index && issue.risk && <span className="d-risk">Main risk: {issue.risk}</span>}
              </>,
              i + 1,
            ),
          )}
          {showOwnRow && option(OWN, <span className="d-l">Your answer or question…</span>, issue.options.length + 1, ownBox)}
        </div>
      </article>
    </>
  )
}

/**
 * P1707: notes typed on earlier runs that no launch delivered. Start fixing sends them with today's
 * answers; this fold says so and shows each one (date, card, the note), so nothing goes unseen.
 */
export function CarriedNotes({ notes, open, setOpen, followUp }: { notes: CarriedNoteView[]; open: boolean; setOpen: (o: boolean) => void; followUp: boolean }) {
  if (!notes.length) return null
  // P1707 round 2: the bottom button's own word — "Start fixing" before the first send, "Send N changes" after
  const lead = followUp ? `Send also includes ${plural(notes.length, 'earlier note')}` : `Start fixing also sends ${plural(notes.length, 'earlier note')}`
  return (
    <div className="d-card d-parked" data-carried-notes>
      <button type="button" className="d-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="d-tri">▶</span>
        {lead}
      </button>
      {open &&
        notes.map((n, k) => (
          // by position: notes saved in one batch share their time, and insights no longer raised share a title
          <div className="d-row" key={k} data-carried-note={n.at}>
            <span className="d-tx">
              <span className="d-ptitle">
                <span className="d-age" data-carried-date={n.at}>{shortDate(n.at)}</span> {n.insight ? `Weekly insight: ${n.title}` : n.title}
              </span>
              {/* the founder's own text: kept whole and wrapped, never clipped (a URL has no break points) */}
              <span className="d-w d-carried-text" data-carried-text>
                {/* P1707 round 3: say which line is the founder's own words */}
                {n.is_question || n.text.trim().endsWith('?') ? 'Your question: ' : 'Your note: '}
                {n.text}
              </span>
            </span>
          </div>
        ))}
    </div>
  )
}

function Parked({ view, readOnly, onBringBack, open, setOpen, boxRef }: { view: DayView; readOnly: boolean; onBringBack: (fp: string) => void; open: boolean; setOpen: (o: boolean) => void; boxRef: RefObject<HTMLDivElement | null> }) {
  if (!view.parked.length) return null
  return (
    <div className="d-card d-parked" ref={boxRef} data-parked-list>
      <button type="button" className="d-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="d-tri">▶</span>Parked ({view.parked.length})
      </button>
      {open &&
        view.parked.map((x) => (
          <div className="d-row" key={x.fp} data-parked={x.fp}>
            <span className="d-tx">
              <span className="d-ptitle">{x.title}</span>
              <span className="d-w">
                parked {shortDate(x.parked.at)}
                {x.parked.text ? ` · ${x.parked.text}` : ''}
              </span>
            </span>
            {!readOnly && (
              <button type="button" className="d-link d-tap" onClick={() => onBringBack(x.fp)}>
                Bring back
              </button>
            )}
          </div>
        ))}
    </div>
  )
}
