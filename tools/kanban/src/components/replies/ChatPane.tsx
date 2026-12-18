// P1873: the chat — thread, status and type menus, the draft, and Send (or Copy), with Open chat beside it.
// Presentational: the draft's timing lives in LeadPanel.

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { Check, CheckCheck, Clock, TriangleAlert, type LucideIcon } from 'lucide-react'
import { chatLink, MAX_TEXT, STATUSES, STATUS_LABEL, TYPES, TYPE_LABEL, type Delivery, type Lead, type LeadStatus, type LeadType } from '../../lib/replies'
import { DELIVERY_TEXT, DRAFT_NOT_SAVED, formatTime, NOT_CONFIRMED } from './util'

const DELIVERY_ICON: Record<Delivery, LucideIcon> = {
  sending: Clock,
  sent: Check,
  confirmed: CheckCheck,
  read: CheckCheck,
  'not-confirmed': TriangleAlert,
}

/** P1880: how far our answer got, exactly as the command reported it. */
function DeliveryMark({ delivery }: { delivery: Delivery }) {
  const Icon = DELIVERY_ICON[delivery]
  return (
    <span className="rp-tick" data-delivery={delivery} role="img" aria-label={DELIVERY_TEXT[delivery]} title={DELIVERY_TEXT[delivery]}>
      <Icon aria-hidden="true" />
    </span>
  )
}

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
  /** true when a board card opened this chat: focus goes to the status menu, once */
  focusStatus?: RefObject<boolean>
}

export function ChatPane(p: ChatProps) {
  const { lead, focusStatus } = p
  const chat = chatLink(lead.chat_url)
  // while this page's own send runs the button stays, off, as "Sending"; the hold shows once it returns
  const held = p.notConfirmed && !p.sending
  const showSend = p.canSend && !held
  const statusRef = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    if (!focusStatus?.current) return
    focusStatus.current = false
    statusRef.current?.focus()
  }, [focusStatus])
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
        <select ref={statusRef} className="rp-select" aria-label="Status" value={lead.status} onChange={(e) => p.onStatus(e.target.value as LeadStatus)}>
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
              {m.delivery && <DeliveryMark delivery={m.delivery} />}
            </small>
            {m.text}
          </div>
        ))}
      </div>
      <div className="rp-chat-foot">
        <textarea aria-label="Draft" placeholder="Your reply" maxLength={MAX_TEXT} value={p.draft} disabled={p.sending} onChange={(e) => p.onDraft(e.target.value)} />
        {held && <div className="rp-banner" role="alert">{NOT_CONFIRMED}</div>}
        {p.refusal && <div className="rp-note">Not sent: {p.refusal}</div>}
        {p.draftFailed && <div className="rp-note" role="alert">{DRAFT_NOT_SAVED}</div>}
        {p.copyNote && <div className="rp-muted" role="status">{p.copyNote}</div>}
        <div className="rp-actions">
          {showSend ? (
            <button type="button" className="rp-btn rp-btn-primary" disabled={p.sending || !p.draft.trim()} onClick={p.onSend}>
              {p.sending ? 'Sending' : 'Send'}
            </button>
          ) : (
            <button type="button" className="rp-btn rp-btn-primary" onClick={p.onCopy}>
              Copy
            </button>
          )}
          {chat && (
            <a className="rp-btn" href={chat} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
              Open chat
            </a>
          )}
        </div>
      </div>
    </section>
  )
}
