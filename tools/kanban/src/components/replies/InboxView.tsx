// P1873: the Inbox, presentational — header, banner, list/board, and the open lead.
// At >=1200 px the page container is height-bounded and never scrolls; only the people list, the
// thread and the assistant log scroll (replies.css).

import { useEffect, useId, useRef, useState } from 'react'
import { STATUSES, STATUS_LABEL, TYPE_LABEL, type Lead, type LeadStatus, type LeadType, type RepliesView } from '../../lib/replies'
import { LeadPanel, type LeadActions } from './LeadPanel'
import { askMark, checkedLine, formatTime, initials, leadKey, notChecked, shownCampaigns, shownLeads, sortLeads, waitingSince, placeBetween, LIST_SORTS, PAGE_BOUND_STYLE, type Ask, type Asks, type ListSort, type Sends } from './util'
import './replies.css'

export type InboxMode = 'list' | 'board'

export interface InboxViewProps {
  view: RepliesView
  filter: string
  onFilter: (campaign: string) => void
  mode: InboxMode
  /** remember=false: a switch the person did not choose (opening a card), not saved as the preference */
  onMode: (m: InboxMode, remember?: boolean) => void
  /** the list's order; the board keeps the founder's own places */
  sort?: ListSort
  onSort?: (s: ListSort) => void
  selectedKey: string | null
  onSelect: (key: string) => void
  /** P1992: this person is open without having been chosen. The page keeps them open when the order changes by itself. */
  onShown?: (key: string) => void
  detailOpen: boolean
  onBack: () => void
  checking: boolean
  note: string | null
  onCheck: () => void
  actions: LeadActions
  /** lead keys whose send this page could not confirm */
  unconfirmed: ReadonlySet<string>
  /** this page's own sends that are running or not yet seen in a view */
  sends?: Sends
  /** this page's questions to the assistant: running, answered and not seen, or failed */
  asks?: Asks
  /** per lead, the question in the assistant's box */
  typed?: ReadonlyMap<string, string>
}

export function TypePill({ type }: { type: LeadType | null }) {
  if (!type) return null
  return <span className={`rp-type rp-type-${type}`}>{TYPE_LABEL[type]}</span>
}

function Meta({ lead, short, ask }: { lead: Lead; short: string | undefined; ask: Ask | undefined }) {
  const mark = askMark(ask)
  if (!lead.type && !short && !mark) return null
  return (
    <span className="rp-meta">
      <TypePill type={lead.type} />
      {short && <span className="rp-tag">{short}</span>}
      {mark && (
        <span className="rp-askmark" data-phase={ask?.phase}>
          {ask?.phase === 'running' && <span className="rp-spin" />}
          {mark}
        </span>
      )}
    </span>
  )
}

function LeadList({ leads, sort, shorts, asks, selectedKey, onSelect }: { leads: Lead[]; sort: ListSort; shorts: Map<string, string>; asks: Asks | undefined; selectedKey: string | null; onSelect: (k: string) => void }) {
  return (
    <nav className="rp-list" aria-label="People">
      {STATUSES.map((s) => {
        const group = leads.filter((l) => l.status === s)
        if (group.length === 0) return null
        return (
          <div key={s}>
            <div className="rp-group">
              {STATUS_LABEL[s]} · {group.length}
            </div>
            {group.map((l) => (
              <button type="button" key={leadKey(l)} className="rp-row" aria-current={leadKey(l) === selectedKey} onClick={() => onSelect(leadKey(l))}>
                <span className="rp-av" aria-hidden="true">{initials(l.name)}</span>
                <span className="rp-rb">
                  <span className="rp-r1">
                    <b>{l.name}</b>
                    <span className="rp-rt">{formatTime(sort === 'waiting' || sort === 'positive' ? (waitingSince(l) ?? l.at) : l.at)}</span>
                  </span>
                  <span className="rp-rs">{l.text}</span>
                  <Meta lead={l} short={shorts.get(l.campaign)} ask={asks?.get(leadKey(l))} />
                </span>
              </button>
            ))}
          </div>
        )
      })}
    </nav>
  )
}

/** The first card of this column whose middle is below the pointer, leaving out the dragged one; null: the end. */
function cardBelow(column: HTMLElement, y: number, dragged: string | null): string | null {
  for (const card of column.querySelectorAll<HTMLElement>('[data-card]')) {
    if (card.dataset.card === dragged) continue
    const box = card.getBoundingClientRect()
    if (y < box.top + box.height / 2) return card.dataset.card ?? null
  }
  return null
}

function Board({ leads, shorts, asks, onSelect, actions }: { leads: Lead[]; shorts: Map<string, string>; asks: Asks | undefined; onSelect: (k: string) => void; actions: LeadActions }) {
  const [over, setOver] = useState<{ status: LeadStatus; before: string | null } | null>(null)
  // dataTransfer cannot be read while a card is still in the air
  const dragged = useRef<string | null>(null)
  const byKey = new Map(leads.map((l) => [leadKey(l), l]))
  // dragging is the only way to change status here; this tells a keyboard user where else to do it
  const hint = useId()
  return (
    <div className="rp-board">
      <span id={hint} hidden>Opens the conversation, where you can change the status</span>
      {STATUSES.map((s) => (
        <section
          key={s}
          className="rp-col"
          aria-label={STATUS_LABEL[s]}
          data-over={over?.status === s}
          data-end={over?.status === s && over.before === null}
          onDragOver={(e) => {
            e.preventDefault()
            const before = cardBelow(e.currentTarget, e.clientY, dragged.current)
            setOver((o) => (o?.status === s && o.before === before ? o : { status: s, before }))
          }}
          onDragLeave={(e) => {
            // moving onto a card inside this column is not leaving it
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
            setOver((o) => (o?.status === s ? null : o))
          }}
          onDrop={(e) => {
            e.preventDefault()
            setOver(null)
            const l = byKey.get(e.dataTransfer.getData('text/plain'))
            if (!l) return
            const column = leads.filter((x) => x.status === s)
            const others = column.filter((x) => x !== l)
            const below = cardBelow(e.currentTarget, e.clientY, leadKey(l))
            const at = below === null ? others.length : others.findIndex((x) => leadKey(x) === below)
            if (l.status === s && column.indexOf(l) === at) return // dropped where it was
            actions.move(l, s, placeBetween(others[at - 1], others[at], l))
          }}
        >
          <h3 className="rp-col-h">
            {STATUS_LABEL[s]} <span>{leads.filter((l) => l.status === s).length}</span>
          </h3>
          {leads
            .filter((l) => l.status === s)
            .map((l) => (
              <div key={leadKey(l)} className="rp-card" data-card={leadKey(l)} data-drop={over?.status === s && over.before === leadKey(l)}>
                {/* the card's own button is the drag handle: a native control, reachable by keyboard */}
                <button
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    dragged.current = leadKey(l)
                    e.dataTransfer.setData('text/plain', leadKey(l))
                  }}
                  onDragEnd={() => {
                    dragged.current = null
                    setOver(null)
                  }}
                  onClick={() => onSelect(leadKey(l))}
                  className="rp-card-open"
                  aria-describedby={hint}
                >
                  <span className="rp-r1">
                    <span className="rp-av" aria-hidden="true">{initials(l.name)}</span>
                    <span className="rp-bn">
                      <b>{l.name}</b>
                      {l.headline && <span className="rp-muted">{l.headline}</span>}
                    </span>
                  </span>
                  <span className="rp-bq">{l.text}</span>
                  <Meta lead={l} short={shorts.get(l.campaign)} ask={asks?.get(leadKey(l))} />
                </button>
              </div>
            ))}
        </section>
      ))}
    </div>
  )
}

export function InboxView(p: InboxViewProps) {
  const campaigns = shownCampaigns(p.view, p.filter)
  const sort = p.sort ?? 'board'
  const leads = p.mode === 'list' ? sortLeads(shownLeads(p.view, p.filter), sort) : shownLeads(p.view, p.filter)
  const stale = notChecked(campaigns)
  const checked = checkedLine(campaigns, p.view.sources)
  const shorts = new Map(p.view.campaigns.map((c) => [c.campaign, c.meta.short]))
  const selected = leads.find((l) => leadKey(l) === p.selectedKey) ?? STATUSES.flatMap((s) => leads.filter((l) => l.status === s))[0] ?? null
  const shownKey = p.mode === 'list' && selected ? leadKey(selected) : null
  const { onShown, selectedKey } = p
  useEffect(() => {
    if (shownKey !== null && shownKey !== selectedKey) onShown?.(shownKey)
  }, [shownKey, selectedKey, onShown])
  // on a phone, "a person is open" only where the chat (and its back button) is actually shown
  const detail = p.detailOpen && p.mode === 'list' && selected !== null
  // who got the very first answer: looked up in every campaign, whatever the filter; undefined when nothing waits
  const first = p.view.first_send
  const firstSend = first ? (p.view.campaigns.flatMap((c) => c.leads).find((l) => l.campaign === first.campaign && l.id === first.lead) ?? null) : undefined
  // set when a board card opens a person, and used up by the chat when it mounts
  const focusStatus = useRef(false)
  return (
    <div className="rp" data-detail={detail} style={PAGE_BOUND_STYLE}>
      <div className="rp-head">
        <h2>Inbox</h2>
        <select className="rp-select" aria-label="Campaign" value={p.filter} onChange={(e) => p.onFilter(e.target.value)}>
          <option value="all">All campaigns</option>
          {p.view.campaigns.map((c) => (
            <option key={c.campaign} value={c.campaign}>
              {c.meta.title}
            </option>
          ))}
        </select>
        <div className="rp-seg" role="group" aria-label="View">
          <button type="button" aria-pressed={p.mode === 'list'} onClick={() => p.onMode('list')}>
            List
          </button>
          <button type="button" aria-pressed={p.mode === 'board'} onClick={() => p.onMode('board')}>
            Board
          </button>
        </div>
        {p.mode === 'list' && p.onSort && (
          <select className="rp-select" aria-label="Sort" value={sort} onChange={(e) => p.onSort?.(e.target.value as ListSort)}>
            {(Object.keys(LIST_SORTS) as ListSort[]).map((s) => (
              <option key={s} value={s}>
                {LIST_SORTS[s]}
              </option>
            ))}
          </select>
        )}
        <span className="rp-spacer" />
        <span className={checked.warn ? 'rp-stale' : 'rp-muted'} role={checked.warn ? 'status' : undefined}>{checked.text}</span>
        {p.note && <span className="rp-note">{p.note}</span>}
        <button type="button" className="rp-btn" disabled={p.checking} onClick={p.onCheck}>
          {p.checking && <span className="rp-spin" />}
          Check now
        </button>
      </div>
      {/* on a phone with a person open the header is hidden, so what it says is shown here instead */}
      {detail && (p.note || checked.warn) && <div className="rp-note rp-phone-note" role="status">{p.note ?? checked.text}</div>}
      {leads.length === 0 ? (
        <div className="rp-empty">{stale ? checked.text : 'No replies yet'}</div>
      ) : p.mode === 'board' ? (
        <Board leads={leads} shorts={shorts} asks={p.asks} onSelect={(k) => { focusStatus.current = true; p.onSelect(k); p.onMode('list', false) }} actions={p.actions} />
      ) : (
        <div className="rp-body">
          <LeadList leads={leads} sort={sort} shorts={shorts} asks={p.asks} selectedKey={selected ? leadKey(selected) : null} onSelect={p.onSelect} />
          {selected && <LeadPanel key={leadKey(selected)} lead={selected} canSend={p.view.capabilities.send} beeper={p.view.sources.beeper} unconfirmed={p.unconfirmed.has(leadKey(selected))} phase={p.sends?.get(leadKey(selected))} ask={p.asks?.get(leadKey(selected))} typed={p.typed?.get(leadKey(selected))} firstSend={firstSend} open={detail} actions={p.actions} onBack={p.onBack} focusStatus={focusStatus} />}
        </div>
      )}
    </div>
  )
}
