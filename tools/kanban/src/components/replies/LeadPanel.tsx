// P1873: one lead's chat + person + assistant. It owns the draft and its timing:
//  - typing saves 1 s after the last key;
//  - Send cancels the timer and waits for any save already in flight, so a late save can never
//    bring back text that has been sent;
//  - leaving the lead (unmount) saves what is typed but not yet saved.
// Remount this component per lead (key) so one lead's draft never reaches another.

import { useEffect, useRef, useState, type RefObject } from 'react'
import type { BeeperState, Lead, LeadStatus, LeadType, Outcome } from '../../lib/replies'
import { ChatPane } from './ChatPane'
import { Assistant, PersonCard } from './Side'
import { copyText, holdOf, isBeeperReason, sendReason, unconfirmedText, type Ask, type SendPhase } from './util'

export interface LeadActions {
  saveDraft: (lead: Lead, text: string) => Promise<boolean>
  send: (lead: Lead, text: string) => Promise<{ state: 'sent' | 'refused' | 'not-confirmed'; reason?: string }>
  /** the page keeps the question and its answer, so they outlive this panel */
  ask: (lead: Lead, text: string) => Promise<void>
  /** the founder has this person's assistant on screen */
  askSeen: (lead: Lead) => void
  /** a question being typed; the page keeps it per person */
  onTyped: (lead: Lead, text: string) => void
  setStatus: (lead: Lead, s: LeadStatus) => void
  setType: (lead: Lead, t: LeadType) => void
  /** a dropped card: status and place in one write */
  move: (lead: Lead, s: LeadStatus, order: number) => void
  /** the founder looked: the unconfirmed answer is in the chat, or not. True when the command settled it. */
  settle: (lead: Lead, outcome: Outcome) => Promise<boolean>
  /** the founder saw the very first answer in LinkedIn */
  firstChecked: () => Promise<void>
  /** re-read the view */
  reload: () => Promise<void>
}

export interface LeadPanelProps {
  lead: Lead
  canSend: boolean
  /** how the last look at Beeper went, for the words beside Send */
  beeper?: BeeperState | null
  /** this page could not confirm a send to this lead: Send stays off */
  unconfirmed: boolean
  /** where this page's own send to this lead is; it outlives this panel */
  phase?: SendPhase
  /** the question to the assistant about this lead; it outlives this panel too */
  ask?: Ask
  /** the question in the box, not sent */
  typed?: string
  /** the very first answer waits for its check: who got it, or null when they cannot be found; undefined: nothing waits */
  firstSend?: Lead | null
  /** on a phone: this person is on screen, not hidden behind the list */
  open?: boolean
  actions: LeadActions
  onBack: () => void
  /** set by a board card that opened this person: the chat takes focus to its status menu */
  focusStatus?: RefObject<boolean>
}

const SAVE_DELAY_MS = 1000

export function LeadPanel({ lead, canSend, beeper, unconfirmed, phase, ask, typed, firstSend, open, actions, onBack, focusStatus }: LeadPanelProps) {
  const [draft, setDraft] = useState(lead.draft ?? '')
  const [sending, setSending] = useState(false)
  const [copyNote, setCopyNote] = useState<string | null>(null)
  const [draftFailed, setDraftFailed] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  // P1992: Beeper is back, so "Beeper is not open" from a refused send is no longer true
  useEffect(() => {
    if (beeper === 'ok') setRefusal((r) => (isBeeperReason(r) ? null : r))
  }, [beeper])

  const latest = useRef(draft)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const alive = useRef(true)
  // a ref, not the `sending` state: two clicks at once both see the old state and both send, and the
  // server's refusal of the second would then hold Send for this person as "not confirmed"
  const inFlight = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const leadRef = useRef(lead)
  leadRef.current = lead
  const actionsRef = useRef(actions)
  actionsRef.current = actions

  const persist = (text: string) => {
    const l = leadRef.current
    chain.current = chain.current
      .then(() => actionsRef.current.saveDraft(l, text))
      .catch(() => false)
      .then((ok) => {
        if (alive.current) setDraftFailed(!ok)
        return ok
      })
    return chain.current
  }
  const cancelTimer = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }

  const onDraft = (text: string) => {
    setDraft(text)
    latest.current = text
    cancelTimer()
    timer.current = setTimeout(() => {
      timer.current = null
      void persist(latest.current)
    }, SAVE_DELAY_MS)
  }

  const putInDraft = (text: string) => {
    cancelTimer()
    setDraft(text)
    latest.current = text
    void persist(text)
  }

  // Leaving the lead: save what is typed and not yet saved.
  useEffect(
    () => () => {
      if (timer.current !== null) {
        clearTimeout(timer.current)
        timer.current = null
        void persist(latest.current)
      }
    },
     
    [],
  )

  // The running send took the text, whether this panel or an earlier one for the same person began it: empty
  // the box. Only at that moment: what is typed afterwards is new, and reopening the person must keep it.
  const phaseBefore = useRef(phase)
  useEffect(() => {
    const before = phaseBefore.current
    phaseBefore.current = phase
    if (before !== 'running' || phase !== 'unseen') return
    cancelTimer()
    setDraft('')
    latest.current = ''
  }, [phase])

  const onSend = async () => {
    const text = latest.current
    if (!text.trim() || inFlight.current) return
    inFlight.current = true
    cancelTimer()
    setSending(true)
    setRefusal(null)
    await chain.current
    const out = await actions.send(lead, text)
    if (out.state === 'refused') {
      setRefusal(sendReason(out.reason))
      // the save that Send cancelled: nothing went out, so the text must survive a reload
      if (alive.current) void persist(latest.current)
    }
    // Any hold is kept by the page, so it outlives this panel. Send stays off until the view is read
    // again: before that, the page cannot show the answer it has just sent.
    await actions.reload()
    inFlight.current = false
    setSending(false)
  }

  const [settling, setSettling] = useState(false)
  const settlingNow = useRef(false)
  /** One click, one command; the buttons rest until the view has been read again. */
  const settle = async (run: () => Promise<unknown>) => {
    if (settlingNow.current) return
    settlingNow.current = true
    setSettling(true)
    try {
      await run()
    } finally {
      settlingNow.current = false
      setSettling(false)
    }
  }
  const onSettle = (outcome: Outcome) =>
    void settle(async () => {
      const text = unconfirmedText(lead)
      const settled = await actions.settle(lead, outcome)
      // it went out, so the box must not offer it again
      if (settled && outcome === 'sent' && text && alive.current && latest.current === text) putInDraft('')
      // typed text is never overwritten
      if (settled && outcome === 'not-sent' && text && alive.current && !latest.current.trim()) putInDraft(text)
    })

  const onCopy = async () => setCopyNote(await copyText(latest.current))

  return (
    <div className="rp-detail">
      <ChatPane
        lead={lead}
        draft={draft}
        sending={sending || phase === 'running'}
        hold={holdOf(lead, { canSend, beeper, firstSend: firstSend !== undefined, unconfirmed, unseen: phase === 'unseen' })}
        firstSend={firstSend ?? null}
        settling={settling}
        onSettle={onSettle}
        onFirstChecked={() => void settle(actions.firstChecked)}
        open={open}
        copyNote={copyNote}
        draftFailed={draftFailed}
        refusal={refusal}
        onDraft={(t) => {
          setCopyNote(null)
          setRefusal(null) // the founder has read it and goes on
          onDraft(t)
        }}
        onSend={() => void onSend()}
        onCopy={() => void onCopy()}
        onStatus={(s) => actions.setStatus(lead, s)}
        onType={(t) => actions.setType(lead, t)}
        onBack={onBack}
        focusStatus={focusStatus}
      />
      <div className="rp-side">
        <PersonCard lead={lead} />
        <Assistant
          entries={lead.assistant}
          ask={ask}
          open={open}
          first={lead.first}
          typed={typed ?? ''}
          onTyped={(t) => actions.onTyped(lead, t)}
          onAsk={(t) => void actions.ask(lead, t)}
          onSeen={() => actions.askSeen(lead)}
          onPutInDraft={putInDraft}
        />
      </div>
    </div>
  )
}
