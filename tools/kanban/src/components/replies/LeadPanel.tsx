// P1873: one lead's chat + person + assistant. It owns the draft and its timing:
//  - typing saves 1 s after the last key;
//  - Send cancels the timer and waits for any save already in flight, so a late save can never
//    bring back text that has been sent;
//  - leaving the lead (unmount) saves what is typed but not yet saved.
// Remount this component per lead (key) so one lead's draft never reaches another.

import { useEffect, useRef, useState } from 'react'
import type { AssistantEntry, Lead, LeadStatus, LeadType } from '../../lib/replies'
import { ChatPane } from './ChatPane'
import { Assistant, PersonCard } from './Side'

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
  actions: LeadActions
  onBack: () => void
}

const SAVE_DELAY_MS = 1000

export function LeadPanel({ lead, canSend, unconfirmed, actions, onBack }: LeadPanelProps) {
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

  const onSend = async () => {
    const text = latest.current
    if (!text.trim() || sending) return
    cancelTimer()
    setSending(true)
    setRefusal(null)
    await chain.current
    const out = await actions.send(lead, text)
    setSending(false)
    if (out.state === 'sent') {
      setDraft('')
      latest.current = ''
    } else if (out.state === 'refused') {
      setRefusal(out.reason ?? 'refused')
    }
    // not-confirmed is held by the page (afterSend), so it outlives this panel and any reload
    await actions.reload()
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

  const onCopy = async () => {
    try {
      if (!navigator.clipboard) throw new Error('no clipboard')
      await navigator.clipboard.writeText(latest.current)
      setCopyNote('Copied')
    } catch {
      setCopyNote('Could not copy. Select the text and copy it')
    }
  }

  return (
    <div className="rp-detail">
      <ChatPane
        lead={lead}
        draft={draft}
        canSend={canSend}
        sending={sending}
        notConfirmed={unconfirmed || lead.send_state === 'not-confirmed'}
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
      />
      <div className="rp-side">
        <PersonCard lead={lead} />
        <Assistant entries={[...lead.assistant, ...extra]} asking={asking} failed={askFailed} onAsk={onAsk} onPutInDraft={putInDraft} />
      </div>
    </div>
  )
}
