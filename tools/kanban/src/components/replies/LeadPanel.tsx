// P1873: one lead's chat + person + assistant. It owns the draft and its timing:
//  - typing saves 1 s after the last key;
//  - Send cancels the timer and waits for any save already in flight, so a late save can never
//    bring back text that has been sent;
//  - leaving the lead (unmount) saves what is typed but not yet saved.
// Remount this component per lead (key) so one lead's draft never reaches another.

import { useEffect, useRef, useState, type RefObject } from 'react'
import type { AssistantEntry, Lead, LeadStatus, LeadType } from '../../lib/replies'
import { ChatPane } from './ChatPane'
import { Assistant, PersonCard } from './Side'
import { copyText, sendHeld, type SendPhase } from './util'

export interface LeadActions {
  saveDraft: (lead: Lead, text: string) => Promise<boolean>
  send: (lead: Lead, text: string) => Promise<{ state: 'sent' | 'refused' | 'not-confirmed'; reason?: string }>
  ask: (lead: Lead, text: string) => Promise<AssistantEntry[] | null>
  setStatus: (lead: Lead, s: LeadStatus) => void
  setType: (lead: Lead, t: LeadType) => void
  /** re-read the view */
  reload: () => Promise<void>
}

export interface LeadPanelProps {
  lead: Lead
  canSend: boolean
  /** this page could not confirm a send to this lead: Send stays off */
  unconfirmed: boolean
  /** where this page's own send to this lead is; it outlives this panel */
  phase?: SendPhase
  actions: LeadActions
  onBack: () => void
  /** set by a board card that opened this person: the chat takes focus to its status menu */
  focusStatus?: RefObject<boolean>
}

const SAVE_DELAY_MS = 1000

export function LeadPanel({ lead, canSend, unconfirmed, phase, actions, onBack, focusStatus }: LeadPanelProps) {
  const [draft, setDraft] = useState(lead.draft ?? '')
  const [sending, setSending] = useState(false)
  const [copyNote, setCopyNote] = useState<string | null>(null)
  const [draftFailed, setDraftFailed] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [extra, setExtra] = useState<AssistantEntry[]>([])
  const [asking, setAsking] = useState(false)
  const [askFailed, setAskFailed] = useState(false)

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

  // A re-read view already carries the answers asked here (the command stores them): drop the local
  // copies, or each one would show twice.
  useEffect(() => setExtra([]), [lead.assistant.length])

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
    if (out.state === 'refused') setRefusal(out.reason ?? 'refused')
    // Any hold is kept by the page, so it outlives this panel. Send stays off until the view is read
    // again: before that, the page cannot show the answer it has just sent.
    await actions.reload()
    inFlight.current = false
    setSending(false)
  }

  const onAsk = async (text: string): Promise<boolean> => {
    setAsking(true)
    setAskFailed(false)
    const entries = await actions.ask(lead, text)
    setAsking(false)
    if (entries) setExtra((x) => [...x, ...entries])
    else setAskFailed(true)
    return entries !== null
  }

  const onCopy = async () => setCopyNote(await copyText(latest.current))

  return (
    <div className="rp-detail">
      <ChatPane
        lead={lead}
        draft={draft}
        canSend={canSend}
        sending={sending || phase === 'running'}
        notConfirmed={unconfirmed || phase === 'unseen' || sendHeld(lead)}
        copyNote={copyNote}
        draftFailed={draftFailed}
        refusal={refusal}
        onDraft={(t) => {
          setCopyNote(null)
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
        <Assistant entries={[...lead.assistant, ...extra]} asking={asking} failed={askFailed} onAsk={onAsk} onPutInDraft={putInDraft} />
      </div>
    </div>
  )
}
