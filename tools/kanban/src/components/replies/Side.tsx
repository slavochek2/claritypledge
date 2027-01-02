// P1873: the right column — the person card, and the assistant under it. All strings are React text.
// The assistant never sends to the person: its button sends the question to the assistant, which can only
// propose text. "Put in draft" moves that into the draft, "Copy" puts it on the clipboard.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isProposal, MAX_TEXT, profileLink, safeLink, type AssistantEntry, type Lead } from '../../lib/replies'
import { copyText, initials, localTime, type Ask } from './util'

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
  return line ? <span>{line}</span> : null
}

/** Longer than about three lines: folded, so a long life story does not push the assistant off the screen. */
const ABOUT_FOLD = 160

function About({ text }: { text: string }) {
  const [all, setAll] = useState(false)
  const long = text.length > ABOUT_FOLD || text.split('\n').length > 3
  return (
    <>
      <p className="rp-p-about" data-folded={long && !all}>{text}</p>
      {long && (
        <button type="button" className="rp-link" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show less' : 'Show more'}
        </button>
      )}
    </>
  )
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
      {/* the headline often is the job title word for word */}
      {role && role !== lead.headline && <div className="rp-p-facts">{role}</div>}
      <div className="rp-p-facts">
        {lead.location && <span>{lead.location}</span>}
        {lead.timezone && <LocalTime timezone={lead.timezone} />}
        {lead.mutual !== null && <span>{lead.mutual} mutual connections</span>}
      </div>
      {lead.about && <About text={lead.about} />}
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
        <button type="button" className="rp-btn" onClick={() => onPutInDraft(text)}>
          Put in draft
        </button>
        <button type="button" className="rp-btn" onClick={() => void copyText(text).then(setNote)}>
          Copy
        </button>
        {note && <span className="rp-muted" role="status">{note}</span>}
      </div>
    </>
  )
}

export interface AssistantProps {
  entries: AssistantEntry[]
  /** the question this page sent about this person, until its answer has been seen */
  ask?: Ask
  /** on a phone: the person is on screen, not hidden behind the list */
  open?: boolean
  /** whose assistant this is: the card with the name may be scrolled away */
  first?: string
  /** the question in the box; the page keeps it, so it stays with its person */
  typed: string
  onTyped: (text: string) => void
  onAsk: (text: string) => void
  /** the answer, or the failure, is on screen */
  onSeen: () => void
  onPutInDraft: (text: string) => void
}

export function Assistant({ entries, ask, open, first, typed, onTyped, onAsk, onSeen, onPutInDraft }: AssistantProps) {
  const box = useRef<HTMLTextAreaElement>(null)
  const running = ask?.phase === 'running'
  const submit = () => {
    if (running) return
    // the button is never dead: with nothing typed it leads to the box. After a question it rests, and a
    // focused button that goes off would drop the keyboard user's place
    box.current?.focus()
    const v = typed.trim()
    if (v) onAsk(v)
  }
  // open at, and follow, the newest answer
  const log = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [entries.length, ask?.phase, open])
  // on a phone this stands hidden behind the list, or below the chat: an answer counts as seen once it is on screen
  const seen = useRef(onSeen)
  seen.current = onSeen
  useEffect(() => {
    if (!ask || ask.phase === 'running' || ask.seen || !log.current) return
    const watch = new IntersectionObserver((e) => {
      if (e.some((x) => x.isIntersecting)) seen.current()
    })
    watch.observe(log.current)
    return () => watch.disconnect()
  }, [ask])
  return (
    <section className="rp-assistant" aria-label="Assistant">
      <div className="rp-as-h"><b>✦ Assistant</b>{first && <span className="rp-muted"> · {first}</span>}</div>
      <div className="rp-alog" ref={log}>
        {entries.map((e, i) => (
          <div key={i} className={`rp-ai ${e.who}`}>
            <div>{e.text}</div>
            {isProposal(e) && <Proposal text={e.draft ?? ''} suggested={e.suggested === true} onPutInDraft={onPutInDraft} />}
          </div>
        ))}
        {running && <div className="rp-ai me">{ask.question}</div>}
        {running && <div className="rp-muted" role="status"><span className="rp-spin" />Thinking</div>}
        {ask?.phase === 'failed' && (
          <div className="rp-note" role="alert">The assistant did not answer. Your question is back in the box, and your draft is unchanged.</div>
        )}
      </div>
      <div className="rp-ask">
        <textarea
          ref={box}
          aria-label="Ask the assistant"
          placeholder="Ask about this person or the reply"
          maxLength={MAX_TEXT}
          value={typed}
          onChange={(e) => onTyped(e.target.value)}
          onKeyDown={(e) => {
            // not while an input method is still composing a character
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
        {/* an arrow, not the word: "Send" under the draft writes to the real person */}
        <button type="button" className="rp-btn rp-ask-send" aria-label="Send to assistant" title="Send to assistant (Enter)" disabled={running} onClick={submit}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </button>
      </div>
    </section>
  )
}
