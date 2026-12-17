// P1873: the Inbox page container — reads the view, runs Check now, and writes status, type, draft,
// ask and send through the board's own routes. Nothing received is logged.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RepliesView } from '../../lib/replies'
import { readPref, STORAGE_KEYS, writePref } from '../../lib/kanbanStorage'
import * as api from './api'
import { InboxView, type InboxMode } from './InboxView'
import type { LeadActions } from './LeadPanel'
import { afterSend, ALREADY_CHECKING, COULD_NOT_READ, leadKey, SAVE_FAILED, withDraft } from './util'

const MODE_PREF = STORAGE_KEYS.repliesView

export function InboxPage({ campaign, onCampaign }: { campaign: string; onCampaign: (c: string) => void }) {
  const [view, setView] = useState<RepliesView | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'unreadable' | 'error'>('loading')
  const [mode, setMode] = useState<InboxMode>(() => (readPref(MODE_PREF) === 'board' ? 'board' : 'list'))
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [unconfirmed, setUnconfirmed] = useState<ReadonlySet<string>>(new Set())
  const alive = useRef(true)

  const apply = useCallback((r: api.ViewResult) => {
    if (!alive.current) return
    if (r.kind === 'ok') {
      setView(r.view)
      setState('ok')
    } else if (r.kind === 'unreadable') setState('unreadable')
    else if (r.kind === 'error') setState('error')
  }, [])

  const reload = useCallback(async () => apply(await api.getView()), [apply])

  useEffect(() => {
    alive.current = true
    void reload()
    return () => {
      alive.current = false
    }
  }, [reload])

  // a change that did not save says so; the re-read view puts the menu or card back where it was
  const saved = useCallback(
    async (ok: boolean) => {
      if (alive.current) setNote((n) => (ok ? (n === SAVE_FAILED ? null : n) : SAVE_FAILED))
      await reload()
    },
    [reload],
  )

  const actions: LeadActions = useMemo(
    () => ({
      saveDraft: async (l, text) => {
        const ok = await api.saveDraft(l.campaign, l.id, text)
        // keep the page's copy in step, or reopening this lead would show the older draft
        if (ok && alive.current) setView((v) => (v ? withDraft(v, l.campaign, l.id, text) : v))
        return ok
      },
      send: async (l, text) => {
        const out = await api.send(l.campaign, l.id, text)
        if (alive.current) setUnconfirmed((u) => afterSend(u, leadKey(l), out.state))
        return out
      },
      ask: (l, text) => api.ask(l.campaign, l.id, text),
      setStatus: (l, s) => {
        void api.setStatus(l.campaign, l.id, s).then(saved)
      },
      setType: (l, t) => {
        void api.setType(l.campaign, l.id, t).then(saved)
      },
      reload,
    }),
    [reload, saved],
  )

  const onCheck = async () => {
    setChecking(true)
    setNote(null)
    const r = await api.checkNow()
    setChecking(false)
    if (r.kind === 'busy') {
      setNote(ALREADY_CHECKING)
      // the other check is still running: look again shortly, and drop the note then
      setTimeout(() => {
        if (!alive.current) return
        setNote((n) => (n === ALREADY_CHECKING ? null : n))
        void reload()
      }, 15000)
    } else apply(r)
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
        if (remember) writePref(MODE_PREF, m)
      }}
      selectedKey={selectedKey}
      onSelect={(k) => {
        setSelectedKey(k)
        setDetailOpen(true)
      }}
      detailOpen={detailOpen}
      onBack={() => setDetailOpen(false)}
      checking={checking}
      note={note}
      onCheck={() => void onCheck()}
      actions={actions}
      unconfirmed={unconfirmed}
    />
  )
}
