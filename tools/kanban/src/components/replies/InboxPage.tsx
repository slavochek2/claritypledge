// P1873: the Inbox page container — reads the view, runs Check now, and writes status, type, draft,
// ask and send through the board's own routes. Nothing received is logged.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RepliesView } from '../../lib/replies'
import { readPref, STORAGE_KEYS, writePref } from '../../lib/kanbanStorage'
import * as api from './api'
import { InboxView, type InboxMode } from './InboxView'
import type { LeadActions } from './LeadPanel'
import { afterRead, beeperAway, afterSend, ALREADY_CHECKING, askSeen, CHECK_FAILED, COULD_NOT_READ, giveBack, leadKey, SAVE_FAILED, settleAsks, takeBack, type ListSort, withAnswer, withAsk, withDraft, without, withSend, type Asks, type Sends } from './util'

const MODE_PREF = STORAGE_KEYS.repliesView
/** P1992: between two looks at Beeper while it is away */
const BEEPER_LOOK_MS = 5000
const SORT_PREF = STORAGE_KEYS.repliesSort

export function InboxPage({ campaign, onCampaign }: { campaign: string; onCampaign: (c: string) => void }) {
  const [view, setView] = useState<RepliesView | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'unreadable' | 'error'>('loading')
  const [sort, setSort] = useState<ListSort>(() => {
    const s = readPref(SORT_PREF)
    return s === 'newest' || s === 'waiting' || s === 'positive' ? s : 'board'
  })
  const [mode, setMode] = useState<InboxMode>(() => (readPref(MODE_PREF) === 'board' ? 'board' : 'list'))
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  // a board card opened this person: going back returns to the board
  const [fromBoard, setFromBoard] = useState(false)
  const [checking, setChecking] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [unconfirmed, setUnconfirmed] = useState<ReadonlySet<string>>(new Set())
  const [sends, setSends] = useState<Sends>(new Map())
  const [asks, setAsks] = useState<Asks>(new Map())
  const asksNow = useRef(asks)
  asksNow.current = asks
  // a ref: two clicks at once both see the old state and would both ask
  const askingNow = useRef(new Set<string>())
  // per person, a question typed and not sent: the panel that shows it is rebuilt for every person
  const [typed, setTyped] = useState<ReadonlyMap<string, string>>(new Map())
  const alive = useRef(true)

  const apply = useCallback((r: api.ViewResult) => {
    if (!alive.current) return
    if (r.kind === 'ok') {
      setView(r.view)
      setSends(afterRead)
      setAsks((a) => settleAsks(a, r.view))
      const late = [...settleAsks(asksNow.current, r.view)].filter(([key, a]) => a.phase === 'answered' && asksNow.current.get(key)?.phase === 'failed')
      if (late.length) setTyped((t) => new Map([...t, ...late.map(([key, a]) => [key, takeBack(a.question, t.get(key) ?? '')] as const)]))
      setState('ok')
    } else if (r.kind === 'unreadable') setState('unreadable')
    else if (r.kind === 'error') setState('error')
  }, [])

  // A read that began before a send finished may lack that answer: showing it would hide the answer and turn
  // Send back on. Such a read is dropped and the view read again. The same for the assistant's answers (P1991).
  const landed = useRef(0)
  const readFresh = useCallback(async (read: () => Promise<api.ViewResult>) => {
    let before = landed.current
    let r = await read()
    while (r.kind === 'ok' && before !== landed.current) {
      before = landed.current
      r = await api.getView()
    }
    return r
  }, [])

  const reload = useCallback(async () => apply(await readFresh(api.getView)), [apply, readFresh])

  useEffect(() => {
    alive.current = true
    void reload()
    return () => {
      alive.current = false
    }
  }, [reload])

  // P1992: while Beeper is away the page looks for it by itself, so Send comes back without a Check now. It only reads.
  // It rests while a check or a send of this page runs, and while nobody can see the page.
  const away = beeperAway(view?.sources)
  const busy = checking || [...sends.values()].includes('running')
  useEffect(() => {
    if (!away || busy) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let over = false
    let looking = false
    const look = async () => {
      clearTimeout(timer)
      if (over || looking || document.hidden) return
      looking = true
      const beeper = await api.beeperCheck()
      // a check or a send has begun meanwhile, or the Inbox was left: what they bring is newer than this
      if (over) return
      if (beeper === 'ok') {
        const r = await readFresh(api.getView)
        if (over) return
        apply(r)
      } else if (beeper) setView((v) => (v ? { ...v, sources: { ...v.sources, beeper } } : v))
      looking = false
      if (!over) timer = setTimeout(() => void look(), BEEPER_LOOK_MS)
    }
    const shown = () => void look()
    void look()
    document.addEventListener('visibilitychange', shown)
    return () => {
      over = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', shown)
    }
  }, [away, busy, apply, readFresh])

  // a change that did not save says so; the re-read view puts the menu or card back where it was
  const saved = useCallback(
    async (ok: boolean) => {
      if (alive.current) setNote((n) => (ok ? (n === SAVE_FAILED ? null : n) : SAVE_FAILED))
      await reload()
    },
    [reload],
  )

  // per lead, the last draft save: a lead's panel is rebuilt when the person is reopened, so the order of its
  // saves and its send is kept here
  const saves = useRef(new Map<string, Promise<unknown>>())

  const actions: LeadActions = useMemo(
    () => ({
      saveDraft: async (l, text) => {
        const key = leadKey(l)
        const save = (saves.current.get(key) ?? Promise.resolve()).then(() => api.saveDraft(l.campaign, l.id, text))
        saves.current.set(key, save)
        const ok = await save
        // a read that began before this save holds the older text
        if (ok) landed.current++
        // keep the page's copy in step, or reopening this lead would show the older draft
        if (ok && alive.current) setView((v) => (v ? withDraft(v, l.campaign, l.id, text) : v))
        return ok
      },
      send: async (l, text) => {
        const key = leadKey(l)
        setSends((s) => withSend(s, key, 'running'))
        await saves.current.get(key)
        const out = await api.send(l.campaign, l.id, text, l.reply_version)
        if (out.state === 'sent') landed.current++
        if (!alive.current) return out
        setUnconfirmed((u) => afterSend(u, key, out.state))
        setSends((s) => withSend(s, key, out.state === 'sent' ? 'unseen' : null))
        // the page's copy of the draft has been sent: reopening this lead must not offer it again
        if (out.state === 'sent') setView((v) => (v ? withDraft(v, l.campaign, l.id, '') : v))
        return out
      },
      ask: async (l, question) => {
        const key = leadKey(l)
        if (askingNow.current.has(key)) return
        askingNow.current.add(key)
        const asked = { question, had: l.assistant.length }
        setAsks((a) => withAsk(a, key, { phase: 'running', ...asked }))
        setTyped((t) => new Map(t).set(key, ''))
        const entries = await api.ask(l.campaign, l.id, question)
        askingNow.current.delete(key)
        if (entries) landed.current++
        if (!alive.current) return
        if (entries) setView((v) => (v ? withAnswer(v, l.campaign, l.id, entries) : v))
        if (entries) {
          // a read may have brought the answer first, and the founder may have seen it already
          setAsks((a) => (a.get(key)?.phase === 'running' ? withAsk(a, key, { phase: 'answered', ...asked }) : a))
          return
        }
        // a read brought the answer meanwhile: nothing failed, and the question must not be offered again
        if (asksNow.current.get(key)?.phase !== 'running') return
        setAsks((a) => withAsk(a, key, { phase: 'failed', ...asked }))
        setTyped((t) => new Map(t).set(key, giveBack(question, t.get(key) ?? '')))
      },
      askSeen: (l) => setAsks((a) => askSeen(a, leadKey(l))),
      onTyped: (l, text) => setTyped((t) => new Map(t).set(leadKey(l), text)),
      setStatus: (l, s) => {
        void api.setStatus(l.campaign, l.id, s).then(saved)
      },
      setType: (l, t) => {
        void api.setType(l.campaign, l.id, t).then(saved)
      },
      move: (l, s, order) => {
        void api.move(l.campaign, l.id, l.status, s, order).then(saved)
      },
      settle: async (l, outcome) => {
        const settled = await api.resolveSend(l.campaign, l.id, outcome)
        // the page's own hold goes only when the command settled something: otherwise that send may still be running
        if (settled && alive.current) setUnconfirmed((u) => without(u, leadKey(l)))
        await saved(settled)
        return settled
      },
      firstChecked: async () => saved(await api.firstSendChecked()),
      reload,
    }),
    [reload, saved],
  )

  const onCheck = async () => {
    setChecking(true)
    setNote(null)
    const r = await readFresh(api.checkNow)
    setChecking(false)
    if (r.kind === 'busy') {
      setNote(ALREADY_CHECKING)
      // the other check is still running: look again shortly, and drop the note then
      setTimeout(() => {
        if (!alive.current) return
        setNote((n) => (n === ALREADY_CHECKING ? null : n))
        void reload()
      }, 15000)
    } else {
      if (r.kind !== 'ok') setNote(CHECK_FAILED)
      apply(r)
    }
  }

  if (state === 'loading') return <div className="rp-empty">Loading</div>
  if (!view) {
    return (
      <div className="rp-empty">
        <div className="rp-banner" role="alert">{state === 'unreadable' ? COULD_NOT_READ : 'Could not reach the board server'}</div>
        <button type="button" className="rp-btn" style={{ marginTop: 12 }} onClick={() => void reload()}>
          Try again
        </button>
      </div>
    )
  }
  return (
    <InboxView
      view={view}
      filter={campaign}
      onFilter={onCampaign}
      mode={mode}
      onMode={(m, remember = true) => {
        setMode(m)
        setFromBoard(m === 'list' && !remember)
        if (remember) writePref(MODE_PREF, m)
      }}
      sort={sort}
      onSort={(s) => {
        setSort(s)
        writePref(SORT_PREF, s)
      }}
      selectedKey={selectedKey}
      onShown={setSelectedKey}
      onSelect={(k) => {
        setSelectedKey(k)
        setFromBoard(false)
        setDetailOpen(true)
      }}
      detailOpen={detailOpen}
      onBack={() => {
        setDetailOpen(false)
        if (fromBoard) setMode('board')
        setFromBoard(false)
      }}
      checking={checking}
      note={note}
      onCheck={() => void onCheck()}
      actions={actions}
      unconfirmed={unconfirmed}
      sends={sends}
      asks={asks}
      typed={typed}
    />
  )
}
