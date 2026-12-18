// P1873: the right column — the person card, and the assistant under it. All strings are React text.
// The assistant has no send control: it can only propose text, which "Put in draft" moves into the box
// and "Copy" puts on the clipboard.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isProposal, MAX_TEXT, profileLink, safeLink, type AssistantEntry, type Lead } from '../../lib/replies'
import { copyText, initials, localTime } from './util'

export function ExtLink({ href, children }: { href: string | null | undefined; children: React.ReactNode }) {
  const safe = safeLink(href)
  if (!safe) return null
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--cp-blue-800)' }}>
      {children}
    </a>
  )
}

/** The filled "in" badge, as drawn in the approved prototype. */
function LinkedInBadge() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="4" fill="#0a66c2" />
      <path
        fill="#fff"
        d="M6.9 9.4h2.6V18H6.9zM8.2 5.3a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM11.1 9.4h2.5v1.2c.4-.7 1.2-1.4 2.6-1.4 2.7 0 3.2 1.8 3.2 4.1V18h-2.6v-4.2c0-1 0-2.3-1.4-2.3s-1.6 1.1-1.6 2.2V18h-2.7z"
      />
    </svg>
  )
}

const MINUTE_MS = 60_000

/** The person's clock, redrawn as each minute starts. Nothing when the zone is unknown to the browser. */
function LocalTime({ timezone }: { timezone: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setTimeout(() => setNow(Date.now()), MINUTE_MS - (Date.now() % MINUTE_MS))
    return () => clearTimeout(t)
  }, [now])
  const line = localTime(timezone, new Date(now))
  return line ? <div className="rp-p-facts">{line}</div> : null
}

export function PersonCard({ lead }: { lead: Lead }) {
  const role = [lead.position, lead.company].filter(Boolean).join(' at ')
  const profile = profileLink(lead.profile_url)
  return (
    <section className="rp-person" aria-label="Person">
      <div className="rp-p-top">
        <span className="rp-av rp-av-lg" aria-hidden="true">{initials(lead.name)}</span>
        <div>
          <div className="rp-p-name">
            {lead.name}
            {profile && (
              <a href={profile} target="_blank" rel="noopener noreferrer" className="rp-li" aria-label={`LinkedIn profile of ${lead.name}`} title="LinkedIn profile">
                <LinkedInBadge />
              </a>
            )}
          </div>
          {lead.headline && <div className="rp-p-head">{lead.headline}</div>}
        </div>
      </div>
      {role && <div className="rp-p-facts">{role}</div>}
      {lead.location && <div className="rp-p-facts">{lead.location}</div>}
      {lead.timezone && <LocalTime timezone={lead.timezone} />}
      {lead.mutual !== null && <div className="rp-p-facts">{lead.mutual} mutual connections</div>}
      {lead.about && <p className="rp-p-about">{lead.about}</p>}
    </section>
  )
}

/** A message the assistant proposes: the founder moves it into the draft or copies it. Never sent from here. */
function Proposal({ text, suggested, onPutInDraft }: { text: string; suggested: boolean; onPutInDraft: (text: string) => void }) {
  const [note, setNote] = useState<string | null>(null)
  return (
    <>
      {suggested && <div className="rp-sug">Suggested answer</div>}
      <div className="rp-prop">{text}</div>
      <div className="rp-actions rp-prop-actions">
        <button type="button" className="rp-btn rp-btn-sm" onClick={() => onPutInDraft(text)}>
          Put in draft
        </button>
        <button type="button" className="rp-btn rp-btn-sm" onClick={() => void copyText(text).then(setNote)}>
          Copy
        </button>
        {note && <span className="rp-muted" role="status">{note}</span>}
      </div>
    </>
  )
}

const CHIPS = ['Make it shorter', 'Answer their question']

export interface AssistantProps {
  entries: AssistantEntry[]
  asking: boolean
  failed: boolean
  /** resolves true when the assistant answered */
  onAsk: (text: string) => Promise<boolean>
  onPutInDraft: (text: string) => void
}

export function Assistant({ entries, asking, failed, onAsk, onPutInDraft }: AssistantProps) {
  const [text, setText] = useState('')
  const submit = (t: string) => {
    const v = t.trim()
    if (!v || asking) return
    // a typed question stays in the box until it is answered, so a failed ask can be sent again
    void onAsk(v).then((ok) => {
      if (ok) setText((cur) => (cur === t ? '' : cur))
    })
  }
  // open at, and follow, the newest answer
  const log = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [entries.length, asking])
  return (
    <section className="rp-assistant" aria-label="Assistant">
      <div className="rp-as-h"><b>✦ Assistant</b></div>
      <div className="rp-alog" ref={log}>
        {entries.map((e, i) => (
          <div key={i} className={`rp-ai ${e.who}`}>
            <div>{e.text}</div>
            {isProposal(e) && <Proposal text={e.draft ?? ''} suggested={e.suggested === true} onPutInDraft={onPutInDraft} />}
          </div>
        ))}
        {asking && <div className="rp-muted"><span className="rp-spin" />Thinking</div>}
        {failed && <div className="rp-note">The assistant did not answer. Your draft is unchanged.</div>}
      </div>
      <div className="rp-chips">
        {CHIPS.map((c) => (
          <button type="button" key={c} disabled={asking} onClick={() => submit(c)}>
            {c}
          </button>
        ))}
      </div>
      <textarea
        aria-label="Ask the assistant"
        placeholder="Ask about this person or the reply"
        maxLength={MAX_TEXT}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            submit(text)
          }
        }}
      />
      {text.trim() && !asking && (
        <div className="rp-actions">
          <button type="button" className="rp-btn" onClick={() => submit(text)}>
            Ask
          </button>
        </div>
      )}
    </section>
  )
}
