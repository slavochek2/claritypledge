// P1873: the right column — the person card, and the assistant under it. All strings are React text.
// The assistant has no send control: it can only propose text, which "Put in draft" moves into the box.

import { useLayoutEffect, useRef, useState } from 'react'
import { MAX_TEXT, safeLink, type AssistantEntry, type Lead } from '../../lib/replies'
import { initials } from './util'

export function ExtLink({ href, children }: { href: string | null | undefined; children: React.ReactNode }) {
  const safe = safeLink(href)
  if (!safe) return null
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--cp-blue-800)' }}>
      {children}
    </a>
  )
}

export function PersonCard({ lead }: { lead: Lead }) {
  const role = [lead.position, lead.company].filter(Boolean).join(' at ')
  return (
    <section className="rp-person" aria-label="Person">
      <div className="rp-p-top">
        <span className="rp-av rp-av-lg" aria-hidden="true">{initials(lead.name)}</span>
        <div>
          <div className="rp-p-name">{lead.name}</div>
          {lead.headline && <div className="rp-p-head">{lead.headline}</div>}
        </div>
      </div>
      {role && <div className="rp-p-facts">{role}</div>}
      {lead.mutual !== null && <div className="rp-p-facts">{lead.mutual} mutual connections</div>}
      {lead.about && <p className="rp-p-about">{lead.about}</p>}
      <ExtLink href={lead.profile_url}>View profile</ExtLink>
    </section>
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
            {e.who === 'ai' && e.draft ? (
              <>
                <div className="rp-prop">{e.draft}</div>
                <button type="button" className="rp-btn rp-btn-sm" style={{ marginTop: 6 }} onClick={() => onPutInDraft(e.draft ?? '')}>
                  Put in draft
                </button>
              </>
            ) : null}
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
