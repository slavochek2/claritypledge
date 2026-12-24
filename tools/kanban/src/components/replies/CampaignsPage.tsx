// P1873, P1911: the Campaigns page — every campaign as a board by status; numbers and links only. No message text is shown here, and the page
// never writes anything.

import { useCallback, useEffect, useRef, useState } from 'react'
import { safeLink, STAGE_LABEL, STAGES, type Campaign, type RepliesView } from '../../lib/replies'
import * as api from './api'
import { ExtLink } from './Side'
import { boardCards, COULD_NOT_READ, type BoardCard } from './util'
import './replies.css'

/** running reads green, anything else grey; the text is the command's own status */
function StatePill({ status }: { status: string | null }) {
  if (!status) return null
  return <span className={`rp-pill ${status.toLowerCase() === 'running' ? 'rp-pill-run' : 'rp-pill-fin'}`}>{status}</span>
}

/** P1883: messages one of the two sources still lacks after a day. Nothing when both have everything. */
function Mismatches({ beeper_lacks, app_lacks }: Campaign['numbers']['mismatches']) {
  const parts = [beeper_lacks > 0 && `${beeper_lacks} in Beeper`, app_lacks > 0 && `${app_lacks} in the campaign app`].filter(Boolean)
  return parts.length ? <div className="rp-muted">Messages missing after 24 hours: {parts.join(', ')}</div> : null
}

export function CampaignDetail({ campaign: c, onBack, onOpenInbox }: { campaign: Campaign; onBack: () => void; onOpenInbox: (id: string) => void }) {
  const n = c.numbers
  const tiles: [string, number][] = [
    ['Written to', n.written_to],
    ['Replied', n.replied],
    ['Positive', n.positive],
    ['Meetings', n.meetings],
  ]
  return (
    <div className="rp-page">
      <div className="rp-head">
        <div className="rp-head-l">
          <button type="button" className="rp-link" onClick={onBack}>
            ← All campaigns
          </button>
          <h2>
            {c.meta.title} <StatePill status={c.meta.status} />
          </h2>
        </div>
        <span className="rp-spacer" />
        <button type="button" className="rp-btn" onClick={() => onOpenInbox(c.campaign)}>
          See replies in the inbox
        </button>
      </div>
      <div className="rp-tiles">
        {tiles.map(([label, v]) => (
          <div className="rp-tile" key={label}>
            <span className="rp-tn">{label}</span>
            <b>{v}</b>
          </div>
        ))}
      </div>
      <div className="rp-box">
        <h3>Results by message</h3>
        <div style={{ overflowX: 'auto' }}>
        <table className="rp-table">
          <thead>
            <tr>
              <th>Message</th>
              <th>Sent</th>
              <th>Replied</th>
              <th>Positive</th>
            </tr>
          </thead>
          <tbody>
            {n.messages.map((m) => (
              <tr key={m.step}>
                <td>{m.step}</td>
                <td>{m.sent}</td>
                <td>{m.replied}</td>
                <td>{m.positive}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
      {(safeLink(c.meta.target_list_url) || safeLink(c.meta.copy_doc_url)) && (
      <div className="rp-box rp-links">
        <ExtLink href={c.meta.target_list_url}>Target list</ExtLink>
        <ExtLink href={c.meta.copy_doc_url}>Copy document</ExtLink>
      </div>
      )}
    </div>
  )
}

function CampaignCard({ card, onOpen }: { card: BoardCard; onOpen: (id: string) => void }) {
  const { tracked, link } = card
  const body = (
    <>
      <b>{card.title}</b>
      {tracked && (
        <div className="rp-muted">
          Written to {tracked.numbers.written_to} · Replied {tracked.numbers.replied}
        </div>
      )}
      {tracked && <Mismatches {...tracked.numbers.mismatches} />}
      {!tracked && (link ? <div className="rp-ccard-go">Target list ↗</div> : <div className="rp-muted">No target list link</div>)}
      {!card.stage && <div className="rp-ccard-odd">Status not recognised</div>}
    </>
  )
  if (tracked) return <button type="button" className="rp-ccard" onClick={() => onOpen(card.id)}>{body}</button>
  if (link) return <a className="rp-ccard" href={link} target="_blank" rel="noopener noreferrer">{body}</a>
  return <div className="rp-ccard rp-ccard-still">{body}</div>
}

export function CampaignsView({ view, openId, onOpen, onOpenInbox }: { view: RepliesView; openId: string | null; onOpen: (id: string | null) => void; onOpenInbox: (id: string) => void }) {
  const cards = boardCards(view)
  const open = cards.find((c) => c.id === openId)?.tracked
  if (open) return <div className="rp" style={{ overflow: 'hidden' }}><CampaignDetail campaign={open} onBack={() => onOpen(null)} onOpenInbox={onOpenInbox} /></div>
  return (
    <div className="rp" style={{ overflow: 'hidden' }}>
      <div className="rp-head">
        <h2>Campaigns</h2>
      </div>
      {cards.length === 0 ? (
        <div className="rp-empty">No campaigns yet</div>
      ) : (
        <div className="rp-board rp-board-5">
          {STAGES.map((stage) => {
            const here = cards.filter((c) => (c.stage ?? 'draft') === stage)
            return (
              <section className="rp-col" key={stage} aria-label={STAGE_LABEL[stage]}>
                <h3 className="rp-col-h">
                  {STAGE_LABEL[stage]} <span>{here.length}</span>
                </h3>
                {here.map((c) => (
                  <CampaignCard key={c.id} card={c} onOpen={onOpen} />
                ))}
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function CampaignsPage({ onOpenInbox }: { onOpenInbox: (id: string) => void }) {
  const [view, setView] = useState<RepliesView | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)

  const alive = useRef(true)
  const load = useCallback(async () => {
    setFailed(null)
    const r = await api.getView()
    if (!alive.current) return
    if (r.kind === 'ok') setView(r.view)
    else setFailed(r.kind === 'unreadable' ? COULD_NOT_READ : 'Could not reach the board server')
  }, [])

  useEffect(() => {
    alive.current = true
    void load()
    return () => {
      alive.current = false
    }
  }, [load])

  if (failed) {
    return (
      <div className="rp-empty">
        <div className="rp-banner" role="alert">{failed}</div>
        <button type="button" className="rp-btn" style={{ marginTop: 12 }} onClick={() => void load()}>
          Try again
        </button>
      </div>
    )
  }
  if (!view) return <div className="rp-empty">Loading</div>
  return <CampaignsView view={view} openId={openId} onOpen={setOpenId} onOpenInbox={onOpenInbox} />
}
