// P1873: the chat — thread, status and type menus, the draft, and Send (or Copy and Open chat).
// Presentational: the draft's timing lives in LeadPanel.

import { useLayoutEffect, useRef } from 'react'
import { MAX_TEXT, STATUSES, STATUS_LABEL, TYPES, TYPE_LABEL, safeLink, type Lead, type LeadStatus, type LeadType } from '../../lib/replies'
import { DRAFT_NOT_SAVED, formatTime, NOT_CONFIRMED } from './util'

export interface ChatProps {
  lead: Lead
  draft: string
  canSend: boolean
  sending: boolean
  notConfirmed: boolean
  refusal: string | null
  /** after Copy: done, or how to copy by hand */
  copyNote: string | null
  /** the last draft save did not go through */
  draftFailed: boolean
  onDraft: (text: string) => void
  onSend: () => void
  onCopy: () => void
  onStatus: (s: LeadStatus) => void
  onType: (t: LeadType) => void
  onBack: () => void
}

export function ChatPane(p: ChatProps) {
  const { lead } = p
  const chat = safeLink(lead.chat_url ?? lead.profile_url)
  const showSend = p.canSend && !p.notConfirmed
  // Open at the newest message, and follow new ones.
  const threadRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lead.id, lead.thread.length])
  return (
    <section className="rp-chat" aria-label="Chat">
      <div className="rp-chat-head">
        <button type="button" className="rp-btn rp-back" onClick={p.onBack}>
          ← All replies
        </button>
        <b>{lead.name}</b>
        <span className="rp-spacer" />
        <select className="rp-select" aria-label="Status" value={lead.status} onChange={(e) => p.onStatus(e.target.value as LeadStatus)}>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <select className="rp-select rp-type-select" data-type={lead.type ?? ""} aria-label="Type" value={lead.type ?? ''} onChange={(e) => p.onType(e.target.value as LeadType)}>
          {lead.type === null && (
            <option value="" disabled>
              Type
            </option>
          )}
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </div>
      <div className="rp-thread" ref={threadRef}>
        {lead.thread.map((m, i) => (
          <div key={i} className={`rp-msg ${m.author}`}>
            <small>
              {m.step !== null ? `Automatic message ${m.step}` : m.author === 'me' ? 'You' : lead.first}
              {m.at ? ` · ${formatTime(m.at)}` : ''}
            </small>
            {m.text}
          </div>
        ))}
      </div>
      <div className="rp-chat-foot">
        <textarea aria-label="Draft" placeholder="Your reply" maxLength={MAX_TEXT} value={p.draft} disabled={p.sending} onChange={(e) => p.onDraft(e.target.value)} />
        {p.notConfirmed && <div className="rp-banner" role="alert">{NOT_CONFIRMED}</div>}
        {p.refusal && <div className="rp-note">Not sent: {p.refusal}</div>}
        {p.draftFailed && <div className="rp-note" role="alert">{DRAFT_NOT_SAVED}</div>}
        {p.copyNote && <div className="rp-muted" role="status">{p.copyNote}</div>}
        <div className="rp-actions">
          {showSend ? (
            <button type="button" className="rp-btn rp-btn-primary" disabled={p.sending || !p.draft.trim()} onClick={p.onSend}>
              {p.sending ? 'Sending' : 'Send'}
            </button>
          ) : (
            <>
              <button type="button" className="rp-btn rp-btn-primary" onClick={p.onCopy}>
                Copy
              </button>
              {chat && (
                <a className="rp-btn" href={chat} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>
                  Open chat
                </a>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  )
}
