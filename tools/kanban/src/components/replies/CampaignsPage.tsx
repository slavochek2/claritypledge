// P1873, P1911: the Campaigns page — every campaign as a board by status; numbers and links only. No message text is shown here.
// The one thing it writes is a campaign's status.

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { STAGE_LABEL, STAGES, type Campaign, type RepliesView, type Stage } from '../../lib/replies'
import * as api from './api'
import { ExtLink } from './Side'
import { boardCards, COULD_NOT_READ, withStage, type BoardCard } from './util'
import './replies.css'

/** The campaigns in the sending app: moving one here does not touch the app. */
const LABEL_ONLY = 'This changes the label only. Linked Helper keeps sending until you pause it there.'

interface Note {
  text: string
  /** a save that failed: it stays until the next move, also when a card is opened or closed */
  failed: boolean
}

const NoteBanner = ({ note }: { note?: Note | null }) =>
  note ? <div className="rp-banner" role={note.failed ? 'alert' : 'status'}>{note.text}</div> : null

function StagePicker({ card, onMove }: { card: BoardCard; onMove: (stage: Stage) => void }) {
  return (
    <label className="rp-stage">
      Status
      <select className="rp-select" value={card.stage ?? ''} onChange={(e) => onMove(e.target.value as Stage)}>
        {!card.stage && <option value="" disabled>Status not recognised</option>}
        {STAGES.map((s) => (
          <option key={s} value={s}>{STAGE_LABEL[s]}</option>
        ))}
      </select>
    </label>
  )
}

/** P1883: messages one of the two sources still lacks after a day. Nothing when both have everything. */
function Mismatches({ beeper_lacks, app_lacks }: Campaign['numbers']['mismatches']) {
  const parts = [beeper_lacks > 0 && `${beeper_lacks} in Beeper`, app_lacks > 0 && `${app_lacks} in the campaign app`].filter(Boolean)
  return parts.length ? <div className="rp-muted">Messages missing after 24 hours: {parts.join(', ')}</div> : null
}

function Numbers({ numbers: n }: { numbers: Campaign['numbers'] }) {
  const tiles: [string, number][] = [
    ['Written to', n.written_to],
    ['Replied', n.replied],
    ['Positive', n.positive],
    ['Meetings', n.meetings],
  ]
  return (
    <>
      <div className="rp-tiles">
        {tiles.map(([label, v]) => (
          <div className="rp-tile" key={label}>
            <span className="rp-tn">{label}</span>
            <b>{v}</b>
          </div>
        ))}
      </div>
      <Mismatches {...n.mismatches} />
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
    </>
  )
}

/** Every campaign has this page: its status, its numbers, then its links. */
export function CampaignDetail({ card, note, onBack, onMove, onOpenInbox }: { card: BoardCard; note?: Note | null; onBack: () => void; onMove: (id: string, stage: Stage) => void; onOpenInbox: (id: string) => void }) {
  const { tracked, links } = card
  return (
    <div className="rp-page">
      <div className="rp-head">
        <div className="rp-head-l">
          <button type="button" className="rp-link" onClick={onBack}>
            ← All campaigns
          </button>
          <h2>{card.title}</h2>
        </div>
        <span className="rp-spacer" />
        <StagePicker card={card} onMove={(stage) => onMove(card.id, stage)} />
        {tracked && (
          <button type="button" className="rp-btn" onClick={() => onOpenInbox(card.id)}>
            See replies in the inbox
          </button>
        )}
      </div>
      <NoteBanner note={note} />
      {tracked ? <Numbers numbers={tracked.numbers} /> : <div className="rp-box rp-muted">No numbers yet</div>}
      <div className="rp-box">
        <h3>Links</h3>
        {links.target || links.copy ? (
          <div className="rp-links">
            <ExtLink href={links.target}>Target list</ExtLink>
            <ExtLink href={links.copy}>Copy document</ExtLink>
          </div>
        ) : (
          <div className="rp-muted">No links yet</div>
        )}
      </div>
    </div>
  )
}

function CampaignCard({ card, hint, onOpen, onDragEnd }: { card: BoardCard; hint: string; onOpen: (id: string) => void; onDragEnd: () => void }) {
  const { tracked } = card
  return (
    <button
      type="button"
      className="rp-ccard"
      draggable
      aria-describedby={hint}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', card.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onDragEnd={onDragEnd}
      onClick={() => onOpen(card.id)}
    >
      <b>{card.title}</b>
      {tracked && (
        <span className="rp-muted">
          Written to {tracked.numbers.written_to} · Replied {tracked.numbers.replied}
        </span>
      )}
      {tracked && <Mismatches {...tracked.numbers.mismatches} />}
      {!card.stage && <span className="rp-ccard-odd">Status not recognised</span>}
    </button>
  )
}

interface ViewProps {
  view: RepliesView
  openId: string | null
  note?: Note | null
  onOpen: (id: string | null) => void
  onMove: (id: string, stage: Stage) => void
  onOpenInbox: (id: string) => void
}

export function CampaignsView({ view, openId, note, onOpen, onMove, onOpenInbox }: ViewProps) {
  const [over, setOver] = useState<Stage | null>(null)
  const hint = useId()
  const cards = boardCards(view)
  const open = cards.find((c) => c.id === openId)
  if (open) return <div className="rp" style={{ overflow: 'hidden' }}><CampaignDetail card={open} note={note} onBack={() => onOpen(null)} onMove={onMove} onOpenInbox={onOpenInbox} /></div>
  return (
    <div className="rp" style={{ overflow: 'hidden' }}>
      <div className="rp-head">
        <h2>Campaigns</h2>
      </div>
      <span id={hint} hidden>Opens the campaign, where you can change the status</span>
      <NoteBanner note={note} />
      {cards.length === 0 && <div className="rp-empty">No campaigns yet</div>}
      <div className="rp-board rp-board-5">
        {STAGES.map((stage) => {
          const here = cards.filter((c) => (c.stage ?? 'draft') === stage)
          return (
            <section
              className="rp-col"
              key={stage}
              aria-label={STAGE_LABEL[stage]}
              data-over={over === stage}
              onDragOver={(e) => {
                e.preventDefault()
                setOver(stage)
              }}
              onDragLeave={(e) => {
                // moving onto a card inside this column is not leaving it
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === stage ? null : o))
              }}
              onDrop={(e) => {
                e.preventDefault()
                setOver(null)
                const card = cards.find((c) => c.id === e.dataTransfer.getData('text/plain'))
                if (card && card.stage !== stage) onMove(card.id, stage)
              }}
            >
              <h3 className="rp-col-h">
                {STAGE_LABEL[stage]} <span>{here.length}</span>
              </h3>
              {here.map((c) => (
                <CampaignCard key={c.id} card={c} hint={hint} onOpen={onOpen} onDragEnd={() => setOver(null)} />
              ))}
            </section>
          )
        })}
      </div>
    </div>
  )
}

export function CampaignsPage({ onOpenInbox }: { onOpenInbox: (id: string) => void }) {
  const [view, setView] = useState<RepliesView | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [note, setNote] = useState<Note | null>(null)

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

  // one after the other, so the last of two quick moves is also the last one saved
  const saving = useRef(Promise.resolve())
  /** what the command last had for each moved campaign: where a failed move goes back to */
  const saved = useRef(new Map<string, Stage | null>())
  /** the newest move of each campaign: only that one may report a failure and put the card back */
  const newest = useRef(new Map<string, symbol>())
  const onMove = (id: string, stage: Stage) => {
    const card = view && boardCards(view).find((c) => c.id === id)
    if (!card) return
    setNote(card.tracked && stage !== 'running' ? { text: `${card.title}: ${LABEL_ONLY}`, failed: false } : null)
    if (!saved.current.has(id)) saved.current.set(id, card.stage)
    const move = Symbol(id)
    newest.current.set(id, move)
    setView((v) => v && withStage(v, id, stage))
    saving.current = saving.current.then(async () => {
      if (await api.setStage(id, stage)) {
        saved.current.set(id, stage)
        return
      }
      if (!alive.current || newest.current.get(id) !== move) return
      const back = saved.current.get(id) ?? null
      setNote({ text: `Could not save the new status of ${card.title}`, failed: true })
      setView((v) => v && withStage(v, id, back))
    })
  }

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
  return <CampaignsView view={view} openId={openId} note={note} onOpen={(id) => { setNote((n) => (n?.failed ? n : null)); setOpenId(id) }} onMove={onMove} onOpenInbox={onOpenInbox} />
}
