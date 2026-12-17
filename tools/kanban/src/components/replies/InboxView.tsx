// P1873: the Inbox, presentational — header, banner, list/board, and the open lead.
// At >=1200 px the page container is height-bounded and never scrolls; only the people list, the
// thread and the assistant log scroll (replies.css).

import { useState } from 'react'
import { STATUSES, STATUS_LABEL, TYPE_LABEL, type Lead, type LeadStatus, type RepliesView } from '../../lib/replies'
import { LeadPanel, type LeadActions } from './LeadPanel'
import { checkedAt, formatTime, leadKey, notChecked, shownCampaigns, shownLeads, PAGE_BOUND_STYLE } from './util'
import './replies.css'

export type InboxMode = 'list' | 'board'

export interface InboxViewProps {
  view: RepliesView
  filter: string
  onFilter: (campaign: string) => void
  mode: InboxMode
  /** remember=false: a switch the person did not choose (opening a card), not saved as the preference */
  onMode: (m: InboxMode, remember?: boolean) => void
  selectedKey: string | null
  onSelect: (key: string) => void
  detailOpen: boolean
  onBack: () => void
  checking: boolean
  note: string | null
  onCheck: () => void
  actions: LeadActions
  /** lead keys whose send this page could not confirm */
  unconfirmed: ReadonlySet<string>
}

function LeadList({ leads, selectedKey, onSelect }: { leads: Lead[]; selectedKey: string | null; onSelect: (k: string) => void }) {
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
                <b>{l.name}</b>
                <span className="rp-muted">{l.headline}</span>
                <span>{l.text}</span>
                {l.type && <span className="rp-chip" style={{ display: 'inline-block' }}>{TYPE_LABEL[l.type]}</span>}
              </button>
            ))}
          </div>
        )
      })}
    </nav>
  )
}

function Board({ leads, onSelect, actions }: { leads: Lead[]; onSelect: (k: string) => void; actions: LeadActions }) {
  const [over, setOver] = useState<LeadStatus | null>(null)
  const byKey = new Map(leads.map((l) => [leadKey(l), l]))
  return (
    <div className="rp-board">
      {STATUSES.map((s) => (
        <section
          key={s}
          className="rp-col"
          aria-label={STATUS_LABEL[s]}
          data-over={over === s}
          onDragOver={(e) => {
            e.preventDefault()
            setOver(s)
          }}
          onDragLeave={(e) => {
            // moving onto a card inside this column is not leaving it
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
            setOver((o) => (o === s ? null : o))
          }}
          onDrop={(e) => {
            e.preventDefault()
            setOver(null)
            const l = byKey.get(e.dataTransfer.getData('text/plain'))
            if (l && l.status !== s) actions.setStatus(l, s)
          }}
        >
          <div className="rp-group" style={{ position: 'static', borderRadius: 6 }}>
            {STATUS_LABEL[s]} · {leads.filter((l) => l.status === s).length}
          </div>
          {leads
            .filter((l) => l.status === s)
            .map((l) => (
              <div key={leadKey(l)} className="rp-card">
                {/* the card's own button is the drag handle: a native control, reachable by keyboard */}
                <button
                  type="button"
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', leadKey(l))}
                  onClick={() => onSelect(leadKey(l))}
                  className="rp-card-open"
                >
                  <b>{l.name}</b>
                  <span className="rp-muted">{l.text}</span>
                </button>
                <select className="rp-select" aria-label={`Status of ${l.name}`} value={l.status} onChange={(e) => actions.setStatus(l, e.target.value as LeadStatus)}>
                  {STATUSES.map((x) => (
                    <option key={x} value={x}>
                      {STATUS_LABEL[x]}
                    </option>
                  ))}
                </select>
              </div>
            ))}
        </section>
      ))}
    </div>
  )
}

export function InboxView(p: InboxViewProps) {
  const campaigns = shownCampaigns(p.view, p.filter)
  const leads = shownLeads(p.view, p.filter)
  const stale = notChecked(campaigns)
  const checked = checkedAt(campaigns)
  const selected = leads.find((l) => leadKey(l) === p.selectedKey) ?? leads[0] ?? null
  // on a phone, "a person is open" only where the chat (and its back button) is actually shown
  const detail = p.detailOpen && p.mode === 'list' && selected !== null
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
        <span className="rp-spacer" />
        <span className="rp-muted">{checked ? `Checked ${formatTime(checked)}` : 'Not checked yet'}</span>
        {p.note && <span className="rp-note">{p.note}</span>}
        <button type="button" className="rp-btn" disabled={p.checking} onClick={p.onCheck}>
          {p.checking && <span className="rp-spin" />}
          Check now
        </button>
      </div>
      {/* on a phone with a person open the header is hidden, so its note is shown here instead */}
      {detail && p.note && <div className="rp-note rp-phone-note" role="status">{p.note}</div>}
      {stale && (
        <div className="rp-banner" role="alert">
          Replies not checked. The list below may be out of date.
        </div>
      )}
      {leads.length === 0 ? (
        !stale && <div className="rp-empty">No replies yet</div>
      ) : p.mode === 'board' ? (
        <Board leads={leads} onSelect={(k) => { p.onSelect(k); p.onMode('list', false) }} actions={p.actions} />
      ) : (
        <div className="rp-body">
          <LeadList leads={leads} selectedKey={selected ? leadKey(selected) : null} onSelect={p.onSelect} />
          {selected && <LeadPanel key={leadKey(selected)} lead={selected} canSend={p.view.capabilities.send} unconfirmed={p.unconfirmed.has(leadKey(selected))} actions={p.actions} onBack={p.onBack} />}
        </div>
      )}
    </div>
  )
}
