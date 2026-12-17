// P1873: the Campaigns page — numbers and links only. No message text is shown here, and the page
// never writes anything.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Campaign, RepliesView } from '../../lib/replies'
import * as api from './api'
import { ExtLink } from './Side'
import { COULD_NOT_READ } from './util'
import './replies.css'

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
        <button type="button" className="rp-btn" onClick={onBack}>
          ← All campaigns
        </button>
        <h2>{c.meta.title}</h2>
        {c.meta.status && <span className="rp-chip">{c.meta.status}</span>}
        <span className="rp-spacer" />
        <button type="button" className="rp-btn rp-btn-primary" onClick={() => onOpenInbox(c.campaign)}>
          See replies in the inbox
        </button>
      </div>
      <div className="rp-tiles">
        {tiles.map(([label, v]) => (
          <div className="rp-tile" key={label}>
            <span className="rp-muted">{label}</span>
            <b>{v}</b>
          </div>
        ))}
      </div>
      <h3 style={{ margin: 0 }}>Results by message</h3>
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
      <div className="rp-actions">
        <ExtLink href={c.meta.target_list_url}>Target list</ExtLink>
        <ExtLink href={c.meta.copy_doc_url}>Copy document</ExtLink>
      </div>
    </div>
  )
}

export function CampaignsView({ view, openId, onOpen, onOpenInbox }: { view: RepliesView; openId: string | null; onOpen: (id: string | null) => void; onOpenInbox: (id: string) => void }) {
  const open = view.campaigns.find((c) => c.campaign === openId)
  if (open) return <div className="rp" style={{ overflow: 'hidden' }}><CampaignDetail campaign={open} onBack={() => onOpen(null)} onOpenInbox={onOpenInbox} /></div>
  return (
    <div className="rp" style={{ overflow: 'hidden' }}>
      <div className="rp-head">
        <h2>Campaigns</h2>
      </div>
      <div className="rp-page">
        {view.campaigns.length === 0 && <div className="rp-empty">No campaigns yet</div>}
        <div className="rp-cards">
          {view.campaigns.map((c) => (
            <button type="button" key={c.campaign} className="rp-ccard" onClick={() => onOpen(c.campaign)}>
              <b>{c.meta.title}</b>
              {c.meta.status && <div className="rp-muted">{c.meta.status}</div>}
              <div>
                Written to {c.numbers.written_to} · Replied {c.numbers.replied}
              </div>
            </button>
          ))}
        </div>
      </div>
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
