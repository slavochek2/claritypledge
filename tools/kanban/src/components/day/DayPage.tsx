// P1399: the Day page shell — tabs, the day switcher, warnings, and the sticky bottom bar
// (pager · Start fixing). Spec §3 and §7 are the contract.
//
// Writes (rule 5): picking an option, "Accept & next" / "Accept" (P1432: written at once, like a
// pick), rating, a typed story (P1860: after a pause, on leaving the box and before Start fixing
// sends), a budget raise or undo, a connection Fix, the custom answer's text (on
// blur), Bring back, a stuck story's Drop / Send again (P1440, P1717), and the batch on Start fixing / copy
// (the unanswered agent work). Paging NEVER writes and never accepts: Previous, Next, ← and → and
// the statement list only move.
//
// PRIVACY: report content lives only in React state, and nothing is logged. The one exception is
// the founder's own unsaved story drafts (P1440 review O1): they are kept in this browser's
// localStorage until they are saved, so a reload does not lose what he typed.

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  OWN,
  PARK,
  cardState,
  clearPosition,
  founderCards,
  hasAgentCard,
  isAgentWork,
  isAnswered,
  pendingPreselected,
  queuedOnPage,
  statementRows,
  storyAnswer,
  type ConnectionView,
  type DayView,
  type DecisionInput,
  type IssueView,
  type StoryEntry,
} from '../../lib/day'
import { copyText, dayLabel, getIndex, getPrompt, getRun, HttpError, postDecisions, postStory, startRun, type DayIndex, type RunPayload } from './api'
import { DailyReport } from './DailyReport'
import { MonitoringTab } from './MonitoringTab'
import { ReflectionTab, BOARD_NOTE, EarlierStoriesOf } from './ReflectionTab'
import { cycle, DEFAULT_POS, sideOf } from './positions'
import { StatsTab } from './StatsTab'
import { BoardsTab } from './BoardsTab'
import './day.css'

type Tab = 'report' | 'stats' | 'analytics' | 'monitoring'
// P1463 round 3: Reflection is not a tab — its statements follow the cards in the Daily report's
// one queue. Tabs are for looking only.
// P1468 review F1: which half of the queue is open (cards or statements) is its own state, not a tab
// value — so Stats → Daily report comes back to the statement that was open.
// P1860: the agent card is its own step between the two.
type Half = 'cards' | 'agent' | 'statements'
const TABS: [Tab, string][] = [
  ['report', 'Daily report'],
  ['stats', 'Stats'],
  ['analytics', 'Analytics'],
  ['monitoring', 'Monitoring'],
]

/** Below ~420px of page width the tabs keep one row with these. */
const SHORT_TAB: Record<Tab, string> = { report: 'Report', stats: 'Stats', analytics: 'Data', monitoring: 'Monitor' }

/** "08:12" in the founder's local time. */
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

const isFree = (id: string | undefined): id is typeof OWN => id === OWN
type WriteResult = { ok: true; /** the run was read again after it */ read?: boolean } | { ok: false; status: number; message: string }

/** A position or a story: either answers a statement (P1440). */
const statementAnswered = (v: DayView, id: string) => typeof v.reflection[id]?.position === 'number' || !!v.reflection[id]?.story

/** True when a key press is typing, so ← → and 1–9 must be left alone. */
function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable || el.closest('[contenteditable=""],[contenteditable="true"]')) return true
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true
  if (el instanceof HTMLInputElement) return !['radio', 'checkbox', 'button', 'submit', 'reset'].includes(el.type)
  return false
}

/**
 * P1440 review O1: unsaved story drafts survive a reload. Storage may be missing or refuse: then they
 * live in memory only. Each draft records the saved version it was typed against (`base`: the
 * story's edited_at, '' when none was saved). A stored copy can be stale — storage that failed after
 * a save still holds the text that save replaced — so a draft whose base is no longer the saved
 * version is dropped, never offered over the newer story (Codex re-review).
 */
interface StoryDraft {
  text: string
  base: string
}
const DRAFTS_KEY = 'day:story-drafts'
/** A save of this draft is in flight: its base is the version that save makes. */
const REBASE = '\u0000rebase'
function readDrafts(): Record<string, StoryDraft> {
  try {
    const v = JSON.parse(window.localStorage.getItem(DRAFTS_KEY) ?? '{}') as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    // a draft without its base (or in any other shape) cannot be checked against the saved story: dropped
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).filter(
        (e): e is [string, StoryDraft] => !!e[1] && typeof e[1] === 'object' && typeof (e[1] as StoryDraft).text === 'string' && typeof (e[1] as StoryDraft).base === 'string',
      ),
    )
  } catch {
    return {}
  }
}
function writeDrafts(d: Record<string, StoryDraft>): void {
  try {
    if (Object.keys(d).length) window.localStorage.setItem(DRAFTS_KEY, JSON.stringify(d))
    else window.localStorage.removeItem(DRAFTS_KEY)
  } catch {
    // storage refused: the drafts stay in memory for this visit
  }
}

const CopyIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="9" width="13" height="13" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
)

/** P1860 R6: a typed story is saved this long after the last key. */
const STORY_PAUSE_MS = 1000

export function DayPage() {
  const [index, setIndex] = useState<DayIndex | null>(null)
  const [indexErr, setIndexErr] = useState<string | null>(null)
  const [runId, setRunId] = useState<string | null>(null)
  const [run, setRun] = useState<RunPayload | null>(null)
  const [runErr, setRunErr] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('report')
  const [half, setHalf] = useState<Half>('cards')
  /** where the pager is in the founder's cards */
  const [idx, setIdx] = useState({ yours: 0 })
  const idxRef = useRef(idx)
  idxRef.current = idx
  const [reflIdx, setReflIdx] = useState(0)
  /**
   * P1440: story text being typed, per (run, statement), kept across runs and reloads until it is
   * saved. The ref is the truth an async save reads; the state is its copy for rendering.
   */
  const [storyDrafts, setStoryDrafts] = useState<Record<string, StoryDraft>>(readDrafts)
  const draftsRef = useRef(storyDrafts)
  const editDrafts = useCallback((f: (d: Record<string, StoryDraft>) => Record<string, StoryDraft>) => {
    const next = f(draftsRef.current)
    if (next === draftsRef.current) return
    draftsRef.current = next
    setStoryDrafts(next)
  }, [])
  useEffect(() => writeDrafts(storyDrafts), [storyDrafts])
  /** the stories (by draft key) whose last save failed: they say so, and wait for the next key, leaving the box or Start fixing */
  const [failedStories, setFailedStories] = useState<ReadonlySet<string>>(new Set())
  const [ownFocus, setOwnFocus] = useState(0)
  const [choice, setChoice] = useState<Record<string, string>>({})
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [toast, setToast] = useState<{ text: string; action?: { label: string; run: () => void } } | null>(null)
  const [busy, setBusy] = useState(false)
  /** Start fixing request in flight (the server waits for Claude to acknowledge, up to ~20s). What
   *  was sent is the server's to say: the bar reads `lastSentAt` / `collectedCount` from the run. */
  const [opening, setOpening] = useState(false)
  /** set when a newer run appeared while this page was open */
  const [newerId, setNewerId] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  /** Tracks the latest in-flight write so Start fixing aborts if a pending decision (e.g. Park) failed to save. */
  /** Every save still running. Start fixing waits for all of them and stops when one fails. */
  const inFlight = useRef(new Set<Promise<WriteResult>>())
  const stories = useRef<Record<string, string>>({})
  /** P1435: positions just written, until the reload after them lands (see setPosition) */
  const pending = useRef(new Map<string, number | null>())
  const toastTimer = useRef<number | undefined>(undefined)
  // The selected run, readable from async callbacks: a response for any other run is dropped.
  const runIdRef = useRef<string | null>(null)
  runIdRef.current = runId
  const latestRef = useRef<string | null>(null)
  /** the last payload of the run on screen, readable before React renders it */
  const payloadRef = useRef<RunPayload | null>(null)

  const say = useCallback((text: string, action?: { label: string; run: () => void }) => {
    setToast({ text, action })
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), action ? 8000 : 3000)
  }, [])

  // ---- loading -------------------------------------------------------------------------

  useEffect(() => {
    getIndex()
      .then((ix) => {
        setIndex(ix)
        if (ix.enabled) {
          latestRef.current = ix.latestId ?? ix.runs[0]?.id ?? null
          setRunId(latestRef.current)
        }
      })
      .catch((e: Error) => setIndexErr(e.message))
  }, [])

  /** Re-read the run list; if the latest run is not the one on screen, offer to open it. */
  const checkNewer = useCallback(async () => {
    try {
      const ix = await getIndex()
      setIndex(ix)
      if (!ix.enabled) return
      const latest = ix.latestId ?? ix.runs[0]?.id ?? null
      const wasLatest = latestRef.current
      latestRef.current = latest
      if (latest && latest !== wasLatest && runIdRef.current === wasLatest) setNewerId(latest)
    } catch {
      // the next action will try again
    }
  }, [])

  const reload = useCallback(
    async (id: string) => {
      try {
        const r = await getRun(id)
        if (runIdRef.current !== id) return null // the founder already switched runs
        payloadRef.current = r
        setRun(r)
        setRunErr(null)
        if (!r.isLatest && id === latestRef.current) void checkNewer()
        return r
      } catch (e) {
        if (runIdRef.current === id) setRunErr((e as Error).message)
        return null
      }
    },
    [checkNewer],
  )

  useEffect(() => {
    if (!runId) return
    payloadRef.current = null
    setRun(null)
    setHalf('cards')
    setIdx({ yours: 0 })
    setReflIdx(0)
    setChoice({})
    setDrafts({})
    setOpening(false)
    stories.current = {}
    pending.current = new Map()
    void reload(runId).then((r) => {
      // P1435: open on the first card, and the first statement, that still needs the founder
      if (r?.kind !== 'ok' || !r.isLatest || runIdRef.current !== runId) return
      const sent = r.sentItems ?? {}
      const y = founderCards(r.view).findIndex((i) => !isAnswered(cardState(i, sent)))
      if (y > 0) setIdx((s) => ({ ...s, yours: y }))
      // a story alone is an answer too (P1440)
      const k = (r.report.reflection?.statements ?? []).findIndex((x) => !statementAnswered(r.view, x.id))
      if (k > 0) setReflIdx(k)
      // P1463: every card answered (or none) and a statement still open — the queue opens there.
      // (A run with no founder card at all opens on its statements whatever their state: see `sec`.)
      if (y === -1 && k >= 0) setHalf('statements')
    })
  }, [runId, reload])

  const ok = run?.kind === 'ok' ? run : null
  const view: DayView | null = ok?.view ?? null
  const readOnly = !ok || !ok.isLatest
  // P1860 R1: one step per card that needs the founder; everything else is on the agent card.
  const issues = useMemo(() => (view ? founderCards(view) : []), [view])
  const agentCard = !!view && hasAgentCard(view)
  const issueIdx = idx.yours
  const setIssueIdx = useCallback((i: number) => setIdx({ yours: i }), [])
  const statements = useMemo(() => ok?.report.reflection?.statements ?? [], [ok])
  /**
   * P1468 review F1: the open part of the queue, on the Daily report tab. What the founder chose, if
   * the run has it; else the first part it has (cards, then statements). The agent card asks nothing,
   * so the page opens on it only when there is nothing else (P1860 R1).
   */
  const sec: Half | null = useMemo(() => {
    if (tab !== 'report') return null
    const has: Record<Half, boolean> = { cards: issues.length > 0, statements: statements.length > 0, agent: agentCard }
    return has[half] ? half : has.cards ? 'cards' : has.statements ? 'statements' : has.agent ? 'agent' : 'cards'
  }, [tab, half, issues.length, statements.length, agentCard])
  // read by an Accept whose save finished after the founder moved to another section (P1463 Codex review)
  const secRef = useRef(sec)
  secRef.current = sec

  useEffect(() => {
    if (issueIdx > 0 && issueIdx >= issues.length) setIssueIdx(Math.max(0, issues.length - 1))
  }, [issues.length, issueIdx, setIssueIdx])

  // ---- writes ---------------------------------------------------------------------------

  /** Writes go one at a time, in click order, each followed by a re-read of the run. */
  const write = useCallback(
    (ds: DecisionInput[], opts: { quiet?: boolean } = {}): Promise<WriteResult> => {
      if (!runId || !ds.length) return Promise.resolve({ ok: true })
      const id = runId
      const next = chain.current.then(
        async (): Promise<WriteResult> => {
          try {
            await postDecisions(id, ds)
            return { ok: true, read: !!(await reload(id)) }
          } catch (e) {
            const status = e instanceof HttpError ? e.status : 0
            if (!opts.quiet) say(`Not saved: ${(e as Error).message}`)
            setChoice((c) => Object.fromEntries(Object.entries(c).filter(([, v]) => isFree(v))))
            if (status === 409) await checkNewer()
            await reload(id)
            return { ok: false, status, message: (e as Error).message }
          }
        },
      )
      chain.current = next
      inFlight.current.add(next)
      void next.finally(() => inFlight.current.delete(next))
      return next
    },
    [runId, reload, say, checkNewer],
  )

  /** An earlier run shows only what was decided on it; the latest run preselects the recommendation. */
  const selected = useCallback(
    (i: IssueView) =>
      readOnly ? i.decision?.option_id ?? '' : choice[i.fp] ?? i.decision?.option_id ?? i.options[i.recommended_index]?.id ?? '',
    [choice, readOnly],
  )

  /** The custom answer picked but no text yet: not an answer. */
  const freeEmpty = useCallback(
    (i: IssueView): boolean => {
      if (!isFree(choice[i.fp])) return false
      return !(drafts[i.fp] ?? (i.decision?.option_id === OWN ? i.decision.text ?? '' : '')).trim()
    },
    [choice, drafts],
  )

  const draftOf = useCallback((i: IssueView) => drafts[i.fp] ?? (i.decision?.option_id === OWN ? i.decision.text ?? '' : ''), [drafts])

  const choose = useCallback(
    (i: IssueView, optionId: string) => {
      if (readOnly) return
      // P1707: an insight card's choices are ordinary decisions; its ledger verdict is the fixing agent's (day-insight.ts)
      setChoice((c) => ({ ...c, [i.fp]: optionId }))
      // Undo on a park gives the note back, so a note saved before this page was opened is kept here
      const note = i.decision?.option_id === OWN ? i.decision.text : undefined
      if (optionId === PARK && note && isAgentWork(i)) setDrafts((d) => ({ ...d, [i.fp]: d[i.fp] ?? note }))
      if (isFree(optionId)) setOwnFocus((n) => n + 1)
      else void write([{ kind: 'option', target: i.fp, option_id: optionId }])
    },
    [readOnly, write],
  )

  /** Custom-answer text not yet in the file (never a custom answer without text). */
  const unsavedFree = useCallback(
    (v: DayView): DecisionInput[] =>
      v.issues.flatMap((i) => {
        if (!isFree(choice[i.fp])) return []
        const text = (drafts[i.fp] ?? '').trim()
        if (!text || (i.decision?.option_id === OWN && i.decision.text === text)) return []
        return [{ kind: 'option' as const, target: i.fp, option_id: OWN, text }]
      }),
    [choice, drafts],
  )

  /** Takes back this run's answer, and what was picked or typed on the page for it. */
  const bringBack = useCallback(
    (fp: string) => {
      const text = (drafts[fp] ?? '').trim()
      if (choice[fp] === PARK && text && view?.issues.some((i) => i.fp === fp && isAgentWork(i))) {
        setChoice((c) => ({ ...c, [fp]: OWN }))
        void write([{ kind: 'option', target: fp, option_id: OWN, text }])
        return
      }
      const without = (d: Record<string, string>) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== fp))
      setChoice(without)
      setDrafts(without)
      void write([{ kind: 'option', target: fp, remove: true }])
    },
    [write, choice, drafts, view],
  )

  const draftBlur = useCallback(
    (i: IssueView) => {
      if (!view || readOnly) return
      // P1860: a note on an agent row is optional, so emptying a saved one takes it back, also while its
      // first save is still running
      if (isAgentWork(i) && choice[i.fp] === OWN && (i.decision?.option_id === OWN || inFlight.current.size > 0) && drafts[i.fp] !== undefined && !drafts[i.fp].trim()) return bringBack(i.fp)
      void write(unsavedFree({ ...view, issues: [i] }))
    },
    [view, readOnly, unsavedFree, write, choice, drafts, bringBack],
  )

  const fix = useCallback((c: ConnectionView) => void write([{ kind: 'connection', target: c.id }]), [write])
  const undoFix = useCallback((c: ConnectionView) => void write([{ kind: 'connection', target: c.id, remove: true }]), [write])
  const raise = useCallback(
    async (target: string, amount: number): Promise<string | null> => {
      const r = await write([{ kind: 'budget', target, amount, scope: 'monthly' }], { quiet: true })
      if (r.ok) {
        say('Added to Start fixing')
        return null
      }
      return r.status === 409 ? 'conflict' : `Not saved: ${r.message}`
    },
    [write, say],
  )
  const undoRaise = useCallback((target: string) => void write([{ kind: 'budget', target, remove: true }]), [write])

  // Both read the newest payload, not the rendered one: a save that follows another must not use the
  // answer from before it.
  const savedAnswer = useCallback(
    (id: string) => (payloadRef.current?.kind === 'ok' ? payloadRef.current.view.reflection[id] : view?.reflection[id]),
    [view],
  )
  const storyOf = useCallback((id: string) => stories.current[id] ?? savedAnswer(id)?.story ?? '', [savedAnswer])
  /**
   * P1435: a position just written, until the reload after it lands. The view only learns of a
   * write after the save AND the reload, so a quick second key press read the old position and
   * wrote the same level again instead of cycling.
   */
  const posOf = useCallback(
    (id: string) => {
      if (pending.current.has(id)) return pending.current.get(id) ?? null
      const v = savedAnswer(id)?.position
      return typeof v === 'number' ? v : null
    },
    [savedAnswer],
  )
  const remember = useCallback(
    (id: string, position: number | null, done: Promise<unknown>) => {
      pending.current.set(id, position)
      void done.then(() => {
        if (pending.current.get(id) === position) pending.current.delete(id)
      })
    },
    [],
  )
  const setPosition = useCallback(
    (id: string, position: number) => {
      if (readOnly) return
      const story = storyOf(id)
      remember(id, position, write([{ kind: 'reflection', target: id, position, ...(story ? { story } : {}) }]))
    },
    [readOnly, storyOf, write, remember],
  )
  /** P1440: clearing a position keeps the story (a story-only answer); never an older story than the one saved last. */
  const removePosition = useCallback((id: string) => remember(id, null, write([clearPosition(id, storyOf(id))])), [write, remember, storyOf])
  /** Drafts are keyed by run and statement: the same statement id on another day is another story. */
  const passId = ok?.report.pass_id ?? ''
  const draftKey = useCallback((id: string) => `${passId}\u0000${id}`, [passId])
  const storyDraftOf = useCallback((id: string): string | undefined => storyDrafts[draftKey(id)]?.text, [storyDrafts, draftKey])
  /** The saved version a draft is typed against: the story's edited_at on this run, '' when none is saved. */
  const baseOf = useCallback((id: string) => ok?.stories?.find((e) => e.run_id === passId && e.target === id)?.edited_at ?? '', [ok, passId])
  const failedRef = useRef(failedStories)
  failedRef.current = failedStories
  const storyTimers = useRef(new Map<string, number>())
  const savingStories = useRef(new Map<string, Promise<boolean>>())
  const saveRef = useRef<(id: string, leaving?: boolean) => Promise<boolean>>(() => Promise.resolve(true))
  const scheduleStory = useCallback((k: string, id: string) => {
    window.clearTimeout(storyTimers.current.get(k))
    storyTimers.current.set(
      k,
      window.setTimeout(() => void saveRef.current(id), STORY_PAUSE_MS),
    )
  }, [])
  const setStoryDraft = useCallback(
    (id: string, text: string) => {
      const k = draftKey(id)
      editDrafts((d) => ({ ...d, [k]: { text, base: d[k]?.base ?? baseOf(id) } }))
      setFailedStories((f) => (f.has(k) ? new Set([...f].filter((x) => x !== k)) : f))
      scheduleStory(k, id)
    },
    [draftKey, baseOf, editDrafts, scheduleStory],
  )
  /**
   * P1860 R6: save the story as it is typed now, with the position it has now. True when nothing is
   * left to save. It never touches the text in the box: what is typed while a save runs stays a draft,
   * rebased onto the saved version, and is saved next. An emptied box deletes the story, so that waits
   * until the founder leaves the box (`leaving`).
   */
  const saveStory = useCallback(
    (id: string, leaving = false): Promise<boolean> => {
      const k = draftKey(id)
      window.clearTimeout(storyTimers.current.get(k))
      storyTimers.current.delete(k)
      const running = savingStories.current.get(k)
      if (running) return leaving ? running.then((ok) => ok && saveRef.current(id, true)) : running
      const draft = draftsRef.current[k]
      const story = draft?.text.trim() ?? ''
      if (readOnly || !draft || story === storyOf(id).trim() || (!story && !leaving)) return Promise.resolve(true)
      const prev = stories.current[id]
      stories.current[id] = story
      editDrafts((d) => ({ ...d, [k]: { ...d[k], base: REBASE } }))
      const saving = write([storyAnswer(id, posOf(id), story)]).then((r) => {
        savingStories.current.delete(k)
        const here = runIdRef.current === runId
        if (!r.ok && here) {
          if (prev === undefined) stories.current = Object.fromEntries(Object.entries(stories.current).filter(([x]) => x !== id))
          else stories.current[id] = prev
        }
        if (!r.ok) setFailedStories((f) => new Set(f).add(k))
        const now = draftsRef.current[k]
        if (!now) return r.ok
        // only the read made after this save knows its version, and that read can fail
        const p = here && r.ok && r.read && payloadRef.current?.kind === 'ok' ? payloadRef.current : null
        const base = !r.ok ? draft.base : p ? (p.stories?.find((e) => e.run_id === p.report.pass_id && e.target === id)?.edited_at ?? '') : REBASE
        // the page shows the saved text itself once the payload says the same
        const same = r.ok && !!p && now.text === (p.view.reflection[id]?.story ?? '')
        editDrafts((d) => (same ? Object.fromEntries(Object.entries(d).filter(([x]) => x !== k)) : { ...d, [k]: { text: now.text, base } }))
        if (r.ok && here && now.text.trim() !== story) scheduleStory(k, id)
        return r.ok
      })
      savingStories.current.set(k, saving)
      return saving
    },
    [draftKey, readOnly, storyOf, posOf, write, runId, editDrafts, scheduleStory],
  )
  saveRef.current = saveStory
  /** Every story typed on this run, saved now. False when one could not be. */
  const flushStories = useCallback(async (): Promise<boolean> => {
    const results = await Promise.all(statements.map((x) => saveRef.current(x.id, true)))
    return results.every(Boolean)
  }, [statements])
  const flushRef = useRef(flushStories)
  flushRef.current = flushStories
  // leaving the page (another board section) saves what was typed, like leaving the box
  useEffect(() => () => void flushRef.current(), [])
  /** Switching runs saves first: the box unmounts without a blur. */
  const openRun = useCallback((id: string) => {
    void flushRef.current()
    setRunId(id)
  }, [])
  // Each run payload checks this run's drafts against what is saved now: a draft typed against an
  // older version, or one that says exactly what is saved, is dropped; one whose save was interrupted
  // (a reload) takes the version the payload names. A draft being saved is that save's to settle. What
  // is left over (typed before a reload) is saved like anything typed now.
  useEffect(() => {
    if (!ok) return
    const pass = ok.report.pass_id
    const prefix = `${pass}\u0000`
    editDrafts((d) => {
      let changed = false
      const next: Record<string, StoryDraft> = {}
      for (const [k, v] of Object.entries(d)) {
        if (!k.startsWith(prefix) || savingStories.current.has(k)) {
          next[k] = v
          continue
        }
        const id = k.slice(prefix.length)
        const base = ok.stories?.find((e) => e.run_id === pass && e.target === id)?.edited_at ?? ''
        if (v.text === (ok.view.reflection[id]?.story ?? '') || (v.base !== REBASE && v.base !== base)) {
          changed = true
          continue
        }
        if (v.base === REBASE) changed = true
        next[k] = { text: v.text, base }
      }
      return changed ? next : d
    })
    if (!ok.isLatest) return
    for (const k of Object.keys(draftsRef.current)) {
      if (k.startsWith(prefix) && !savingStories.current.has(k) && !storyTimers.current.has(k) && !failedRef.current.has(k)) scheduleStory(k, k.slice(prefix.length))
    }
  }, [ok, editDrafts, scheduleStory])
  /** The story as it would be saved now: what is being typed, else the last one saved. */
  const storyNow = useCallback((id: string) => (storyDraftOf(id) ?? storyOf(id)).trim(), [storyDraftOf, storyOf])
  /** Typed but not saved: the box says something other than the saved story (P1440 review O2). */
  const isUnsaved = useCallback((id: string) => !readOnly && storyDraftOf(id) !== undefined && storyNow(id) !== storyOf(id).trim(), [readOnly, storyDraftOf, storyNow, storyOf])
  /** Its last save failed, and nothing was typed since. */
  const notSaved = useCallback((id: string) => isUnsaved(id) && failedStories.has(draftKey(id)), [isUnsaved, failedStories, draftKey])

  /** P1440/P1717: Drop on a stuck story (outcome "acted", note BOARD_NOTE) or Send again, in click order with the other writes; one at a time per story. */
  const storyBusy = useRef(new Set<string>())
  const [busyStories, setBusyStories] = useState<ReadonlySet<string>>(new Set())
  const storyAction = useCallback(
    (action: 'done' | 'resend', e: StoryEntry) => {
      const k = `${e.run_id}\u0000${e.target}`
      if (!runId || readOnly || storyBusy.current.has(k)) return
      storyBusy.current.add(k)
      setBusyStories(new Set(storyBusy.current))
      const id = runId
      const base = { run_id: e.run_id, target: e.target, story_hash: e.hash, version: e.edited_at }
      chain.current = chain.current.then(async () => {
        try {
          await postStory(action, action === 'done' ? { ...base, outcome: 'acted', note: BOARD_NOTE } : base)
        } catch (err) {
          say(`Not saved: ${(err as Error).message}`)
        }
        await reload(id)
        storyBusy.current.delete(k)
        setBusyStories(new Set(storyBusy.current))
      })
    },
    [runId, readOnly, reload, say],
  )

  // ---- what Start fixing sends (decision 1B) --------------------------------------------

  const scrollToCards = useCallback(() => {
    const root = rootRef.current
    const top = root?.querySelector('.d-main')
    if (!root || !top) return
    // Walk up to the actual scrolling container (board shell uses overflow-y: auto; fallback to document).
    let sc: Element | null = root.parentElement
    while (sc && sc !== document.documentElement) {
      const oy = window.getComputedStyle(sc).overflowY
      if ((oy === 'auto' || oy === 'scroll') && sc.scrollHeight > sc.clientHeight) break
      sc = sc.parentElement
    }
    const container = sc && sc !== document.documentElement ? sc : document.scrollingElement
    if (!container) return
    const cr = container === document.scrollingElement ? { top: 0 } : container.getBoundingClientRect()
    if (top.getBoundingClientRect().top < cr.top) container.scrollTop = 0
  }, [])

  /** Open a founder card. */
  const jumpTo = useCallback(
    (fp: string) => {
      const y = issues.findIndex((x) => x.fp === fp)
      if (y >= 0) {
        setIdx({ yours: y })
        setHalf('cards')
        scrollToCards()
      }
      setTab('report')
    },
    [issues, scrollToCards],
  )

  /** The founder's answer is on the page but not in the file yet: typed text, or a pick still being written (P1707: insight cards too). */
  const queuedLocally = useCallback((i: IssueView) => queuedOnPage(i, choice[i.fp], drafts[i.fp] ?? ''), [choice, drafts])
  /** Stories typed a moment ago: Start fixing saves and sends them, so they count before they are saved. */
  const typedStories = statements.filter((s) => isUnsaved(s.id) && storyNow(s.id) && !ok?.stories?.some((e) => e.run_id === passId && e.target === s.id && e.state !== 'done')).length
  /** The button counts what will actually be sent: the server's count + what is only on the page. */
  const sendCount = (ok?.collectedCount ?? 0) + (view ? view.issues.filter(queuedLocally).length : 0) + typedStories

  // ---- Start fixing / copy (rule 3) -------------------------------------------------------

  const startRef = useRef<(mode: 'start' | 'copy') => Promise<void>>(async () => {})
  const startFixing = useCallback(
    async (mode: 'start' | 'copy') => {
      if (!runId || readOnly || busy || !view) return
      // A custom answer with no text is not an answer: send the founder back to it. (An agent row's note
      // is optional: left empty, the row goes out as it is.)
      const empty = issues.find((i) => freeEmpty(i))
      if (empty) {
        say('Write your answer or question first, or pick another answer')
        jumpTo(empty.fp)
        return
      }
      setBusy(true)
      try {
        // an answer still being written when Start fixing is pressed: if any one fails (a Park, say), the
        // launch stops, whatever is written after it
        const answers = [...inFlight.current]
        // a story that cannot be saved stops it too: it would be left out of what is sent
        if (!(await flushStories())) return
        await chain.current
        if ((await Promise.all(answers)).some((r) => !r.ok)) return
        const fresh = await getRun(runId)
        if (fresh.kind !== 'ok' || !fresh.isLatest) {
          void checkNewer()
          throw new Error('a newer run is here')
        }
        const free = unsavedFree(fresh.view)
        const typed = new Set(free.map((d) => d.target))
        const freeFps = new Set(issues.filter((i) => isFree(choice[i.fp])).map((i) => i.fp).concat([...typed]))
        const batch = [...free, ...pendingPreselected(fresh.view).filter((d) => !freeFps.has(d.target))]
        if (batch.length) await postDecisions(runId, batch)
        if (mode === 'copy') {
          await copyText((await getPrompt()).prompt)
          say('Prompt copied')
          return
        }
        setOpening(true)
        const r = await startRun(runId)
        // Never auto-copy here: by now focus may be in the terminal and the copy can fail silently.
        const copy = { label: 'Copy', run: () => void startRef.current('copy') }
        if (r.status === 200 && r.body.launched) {
          const n = r.body.count ?? 0
          say(
            r.body.followUp
              ? `Sent ${n} change${n === 1 ? '' : 's'} to a new terminal ${r.body.how === 'window' ? 'window' : 'tab'}`
              : r.body.how === 'window'
                ? 'Opened a new window in your terminal'
                : 'Opened a new tab in your terminal',
          )
        } else if (r.status === 429) say('A session is opening, or one started less than a minute ago.', copy)
        else if (r.status === 409 && r.body.reason === 'already-sent') say('Already sent to your terminal; nothing has changed since.', copy)
        else if (r.status === 502) say('Couldn’t start a session in the terminal.', copy)
        else {
          if (r.status === 409 && r.body.reason === 'not-latest') void checkNewer()
          say(`Couldn’t start: ${r.body.error ?? `request failed (${r.status})`}`)
        }
      } catch (e) {
        if (e instanceof HttpError && e.status === 409) void checkNewer()
        say(`${mode === 'copy' ? 'Couldn’t copy' : 'Couldn’t start'}: ${(e as Error).message}`)
      } finally {
        setOpening(false)
        setBusy(false)
        await reload(runId)
      }
    },
    [runId, readOnly, busy, view, issues, freeEmpty, unsavedFree, choice, jumpTo, reload, say, checkNewer, flushStories],
  )
  startRef.current = startFixing

  // ---- paging (never writes) -------------------------------------------------------------

  const nav = useMemo(
    () =>
      sec === 'cards' && issues.length
        ? { i: Math.min(issueIdx, issues.length - 1), n: issues.length, lab: 'issue' }
        : sec === 'agent'
          ? { i: 0, n: 1, lab: 'card' }
          : sec === 'statements'
            ? { i: Math.min(reflIdx, statements.length - 1), n: statements.length, lab: 'statement' }
            : null,
    [sec, issues.length, issueIdx, reflIdx, statements.length],
  )

  /** The current card is an unanswered card whose recommendation is not Park: Accept is offered. */
  const accepting = useMemo(() => {
    const cur = sec === 'cards' && !readOnly ? issues[nav?.i ?? -1] : undefined
    return !!cur && !cur.decision && !isAnswered(cardState(cur, ok?.sentItems ?? {})) && choice[cur.fp] === undefined && !!cur.options[cur.recommended_index] && cur.options[cur.recommended_index].id !== PARK
  }, [sec, readOnly, issues, nav, choice, ok])
  /** P1463, P1860: the one queue the bottom bar walks: the founder's cards, the agent card, the statements. */
  const agentSteps = agentCard ? 1 : 0
  const queue = useMemo(() => {
    if (!nav) return nav
    const before = sec === 'statements' ? issues.length + agentSteps : sec === 'agent' ? issues.length : 0
    return { i: before + nav.i, n: issues.length + agentSteps + statements.length }
  }, [nav, sec, issues.length, agentSteps, statements.length])
  /** Pure paging: never accepts (rule 5). */
  const page = useCallback(
    (dir: -1 | 1) => {
      if (!queue) return
      const to = queue.i + dir
      if (to < 0 || to >= queue.n) return
      if (to < issues.length) {
        setHalf('cards')
        setIssueIdx(to)
      } else if (to < issues.length + agentSteps) setHalf('agent')
      else {
        setHalf('statements')
        setReflIdx(to - issues.length - agentSteps)
      }
      scrollToCards()
    },
    [queue, issues.length, agentSteps, setIssueIdx, scrollToCards],
  )
  /** P1860 R5: what Accept & next goes to: the next unanswered card (after this one, then from the top), else the first unanswered statement. */
  const nextOpen = useMemo((): { half: Half; at: number } | null => {
    if (sec !== 'cards' || !nav || !view) return null
    const sent = ok?.sentItems ?? {}
    for (let step = 1; step < issues.length; step++) {
      const at = (nav.i + step) % issues.length
      if (!isAnswered(cardState(issues[at], sent))) return { half: 'cards', at }
    }
    const at = statements.findIndex((x) => !statementAnswered(view, x.id))
    return at >= 0 ? { half: 'statements', at } : null
  }, [sec, nav, view, ok, issues, statements])

  /**
   * "Accept & next" / "Accept" (P1432): writes the recommended answer at once, exactly like picking
   * it, then moves on. An answered card writes nothing; Accept never parks (only the founder parks,
   * by picking Park); a failed write keeps the card where it is, unanswered, with the error shown.
   */
  const acceptingNow = useRef(false)
  /** `clicks` is the browser's click count: the second click of a double click must not accept the card the first moved to, unseen */
  const accept = useCallback(async (clicks = 1) => {
    if (!accepting || !nav || acceptingNow.current || clicks > 1) return
    const at = nav.i
    const cur = issues[at]
    const rec = cur?.options[cur.recommended_index]?.id
    if (!cur || !rec || rec === PARK) return
    // a second click before the re-render must not write a second line
    acceptingNow.current = true
    try {
      setChoice((c) => ({ ...c, [cur.fp]: rec }))
      const r = await write([{ kind: 'option', target: cur.fp, option_id: rec }])
      // move on only if the founder is still on that card: paging during the save wins
      if (r.ok && nextOpen && runIdRef.current === runId && secRef.current === 'cards' && idxRef.current.yours === at) {
        setHalf(nextOpen.half)
        if (nextOpen.half === 'cards') setIssueIdx(nextOpen.at)
        else setReflIdx(nextOpen.at)
        scrollToCards()
      }
    } finally {
      acceptingNow.current = false
    }
  }, [accepting, nav, issues, write, runId, nextOpen, setIssueIdx, scrollToCards])

  // ---- keyboard: ← → page, 1–9 choose, 1 2 3 rate ---------------------------------------

  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keyRef.current = (e: KeyboardEvent) => {
    if (!ok || !sec) return
    if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return
    const onRadio = e.target instanceof HTMLInputElement && e.target.type === 'radio'
    // ↑ ↓ on a focused radio would silently change the answer (= a write). Answers change by
    // click or number key only.
    if (onRadio && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      return
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      // On a focused radio the browser would also move the selection (= a write); stop that.
      if (onRadio || nav) e.preventDefault()
      page(e.key === 'ArrowLeft' ? -1 : 1)
      return
    }
    if (!/^[1-9]$/.test(e.key) || readOnly || busy) return
    const n = Number(e.key)
    if (sec === 'cards' && nav) {
      const issue = issues[nav.i]
      if (!issue) return
      // the custom answer is numbered after the listed options
      if (n === issue.options.length + 1) {
        e.preventDefault()
        choose(issue, OWN)
        return
      }
      const opt = issue.options[n - 1]
      if (!opt) return
      e.preventDefault()
      if (selected(issue) !== opt.id || !issue.decision) choose(issue, opt.id)
    } else if (sec === 'statements' && nav && n <= 3) {
      const s = statements[nav.i]
      const side = (['disagree', 'unsure', 'agree'] as const)[n - 1]
      const cur = posOf(s.id)
      e.preventDefault()
      if (typeof cur === 'number' && sideOf(cur) === side) {
        if (side !== 'unsure') setPosition(s.id, cycle(cur))
      } else setPosition(s.id, DEFAULT_POS[side])
    }
  }
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e)
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [])

  // ---- render --------------------------------------------------------------------------

  if (indexErr) return <Shell rootRef={rootRef} note={`The Day page couldn’t load: ${indexErr}`} />
  if (!index) return <Shell rootRef={rootRef} note="Loading…" info />
  if (!index.enabled) return <Shell rootRef={rootRef} note="The Day page is off." info />
  if (index.state === 'absent') return <Shell rootRef={rootRef} note="The day-data folder is missing." />
  if (index.state === 'error') return <Shell rootRef={rootRef} note="The day-data folder can’t be read." />
  if (!index.runs.length) return <Shell rootRef={rootRef} note="No runs recorded yet. Run /day to create one." info />

  const runs = index.runs
  const pos = Math.max(0, runs.findIndex((r) => r.id === runId))
  const summary = runs[pos]
  const latestId = index.latestId ?? runs[0].id
  const reviews = ok?.report.reviews ?? summary?.reviews ?? []
  const when = dayLabel(ok?.report.started_at ?? summary?.startedAt)

  const hasBar = tab === 'report' || tab === 'monitoring'
  const toastBox = toast && (
    <div className="d-toast" role="status">
      {toast.text}
      {toast.action && (
        <button
          type="button"
          className="d-toastact"
          onClick={() => {
            const run = toast.action?.run
            setToast(null)
            run?.()
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>
  )

  return (
    <div className="day-root" ref={rootRef}>
      <header className="d-topbar">
        <div className="d-col">
          <div className="d-tabs" role="tablist" aria-label="Day">
            {TABS.map(([k, label]) => (
              <button type="button" role="tab" key={k} aria-selected={tab === k} aria-label={label} onClick={() => setTab(k)}>
                <span className="d-tl">{label}</span>
                <span className="d-ts" aria-hidden="true">
                  {SHORT_TAB[k]}
                </span>
              </button>
            ))}
          </div>
          <div className="d-subrow">
            <div className="d-days">
              <button type="button" aria-label="Previous run" disabled={pos >= runs.length - 1} onClick={() => openRun(runs[pos + 1].id)}>
                ‹
              </button>
              <span data-run-date>{when}</span>
              <button type="button" aria-label="Next run" disabled={pos <= 0} onClick={() => openRun(runs[pos - 1].id)}>
                ›
              </button>
            </div>
            {reviews.map((r) => (
              <span className="d-runbadge" key={r}>
                {r === 'weekly' ? 'Weekly review' : 'Monthly review'}
              </span>
            ))}
          </div>
        </div>
      </header>

      {/* while Start fixing reads, writes and sends, nothing can be answered or typed: it would miss the launch, or be
          overwritten by its defaults */}
      <main className="d-main" inert={busy}>
        <div className="d-col">
          {newerId && newerId !== runId && (
            <div className="d-note d-banner" role="status" data-newer>
              <span>A newer run is here.</span>
              <button
                type="button"
                className="d-link d-tap"
                onClick={() => {
                  openRun(newerId)
                  setNewerId(null)
                }}
              >
                Open it
              </button>
            </div>
          )}
          {!(newerId && newerId !== runId) && run && !run.isLatest && runId !== latestId && (
            <div className="d-note info d-banner" role="status">
              <span>You’re looking at {when}. Decisions apply to the latest run only.</span>
              <button type="button" className="d-link d-tap" onClick={() => openRun(latestId)}>
                Back to today
              </button>
            </div>
          )}
          {ok?.warnings.includes('stale') && <div className="d-note">No run since {when}. Run /day to refresh.</div>}
          {ok?.warnings.includes('unfinished') && (
            <div className="d-note">
              {ok.report.state === 'running' ? 'This run hasn’t finished. What’s below is partial.' : 'This run stopped early. What’s below is partial.'}
            </div>
          )}
          {ok && ok.droppedRows > 0 && (
            <div className="d-note info">
              {ok.droppedRows} row{ok.droppedRows === 1 ? '' : 's'} in this run couldn’t be read.
            </div>
          )}
          {runErr && <div className="d-note">This run couldn’t be loaded: {runErr}</div>}

          {!run && !runErr && <div className="d-note info">Loading…</div>}
          {run?.kind === 'unreadable' && (
            <div className="d-note d-banner" data-unreadable-box>
              <span>
                <span data-unreadable>{run.isLatest || run.id === latestId ? 'The latest run’s file can’t be read.' : 'This run’s file can’t be read.'}</span>{' '}
                Run /day again to rewrite it.
              </span>
              {pos < runs.length - 1 && (
                <button type="button" className="d-link d-tap" onClick={() => openRun(runs[pos + 1].id)}>
                  Open the previous run
                </button>
              )}
            </div>
          )}
          {run?.kind === 'other-schema' && (
            <>
              <div className="d-note info">This run uses a newer report format. Showing it as text.</div>
              <pre className="d-card d-pre">{run.text}</pre>
            </>
          )}
          {ok && view && (
            <>
              {/* P1468: one layout for the queue — the card or the statement opens inside it */}
              {tab === 'report' && ok.insightsError && (
                <div className="d-note" role="alert" data-insights-error>
                  Insights could not load
                </div>
              )}
              {tab === 'report' && (
                <DailyReport
                  key={ok.id}
                  report={ok.report}
                  view={view}
                  readOnly={readOnly}
                  issues={issues}
                  index={issueIdx}
                  followUp={!readOnly && !!ok.lastSentAt}
                  onJump={jumpTo}
                  selected={selected}
                  draftOf={draftOf}
                  onChoose={choose}
                  onDraft={(i, text) => {
                    setDrafts((d) => ({ ...d, [i.fp]: text }))
                    // an agent row's box stays open after its note is taken back or a park is undone: typing in it is a note again
                    if (isAgentWork(i)) setChoice((c) => (c[i.fp] === OWN ? c : { ...c, [i.fp]: OWN }))
                  }}
                  onDraftBlur={draftBlur}
                  ownFocus={ownFocus}
                  onFix={fix}
                  onUndoFix={undoFix}
                  onBringBack={bringBack}
                  sent={ok.sentItems ?? {}}
                  carried={ok.isLatest ? ok.carriedNotes : undefined}
                  statements={{
                    ...statementRows(statements, view, notSaved),
                    current: sec === 'statements' ? Math.min(reflIdx, statements.length - 1) : -1,
                    onPick: (k) => {
                      setHalf('statements')
                      setReflIdx(k)
                      scrollToCards()
                    },
                  }}
                  onCards={() => setHalf('cards')}
                  agentOpen={sec === 'agent'}
                  onAgent={() => {
                    setHalf('agent')
                    scrollToCards()
                  }}
                  statement={
                    sec === 'statements' ? (
                      <ReflectionTab
                        statements={statements}
                        view={view}
                        readOnly={readOnly}
                        index={reflIdx}
                        onPosition={setPosition}
                        onRemove={removePosition}
                        runId={ok.report.pass_id}
                        stories={ok.stories ?? []}
                        draftOf={storyDraftOf}
                        unsaved={isUnsaved}
                        notSaved={notSaved}
                        onLeave={(id) => void saveStory(id, true)}
                        busy={busyStories}
                        onDraft={setStoryDraft}
                        onMarkDone={(e) => storyAction('done', e)}
                        onResend={(e) => storyAction('resend', e)}
                      />
                    ) : undefined
                  }
                  afterStatement={
                    <EarlierStoriesOf stories={ok.stories ?? []} runId={ok.report.pass_id} readOnly={readOnly} busy={busyStories} onMarkDone={(e) => storyAction('done', e)} onResend={(e) => storyAction('resend', e)} />
                  }
                />
              )}
              {tab === 'stats' && <StatsTab stats={ok.report.stats} notes={ok.report.notes} goals={ok.report.goals} goal={ok.report.goal} />}
              {tab === 'analytics' && <BoardsTab />}
              {tab === 'monitoring' && (
                <MonitoringTab report={ok.report} view={view} readOnly={readOnly} quotaHistory={ok.quotaHistory} onRaise={raise} onUndoRaise={undoRaise} />
              )}
            </>
          )}
        </div>
      </main>

      {/* P1860 R6: Stats and Analytics have nothing to page or send; only a message still shows there */}
      {ok && !hasBar && toastBox && <div className="d-gbar d-bare">{toastBox}</div>}
      {ok && hasBar && (
        <div className="d-gbar" data-bottom-bar>
          {toastBox}
          <div className="d-col">
            <div className="d-gin">
              {nav ? (
                <div className="d-bnav">
                  <button type="button" className="d-nbtn" aria-label={`Previous ${nav.lab}`} title="Previous (←)" disabled={(queue ?? nav).i === 0} onClick={() => page(-1)}>
                    ‹<span className="d-nl">Previous</span>
                  </button>
                  <span className="d-bpos">
                    {(queue ?? nav).i + 1} of {(queue ?? nav).n}
                  </span>
                  <button type="button" className="d-nbtn" aria-label={`Next ${nav.lab}`} title="Next (→)" disabled={(queue ?? nav).i >= (queue ?? nav).n - 1} onClick={() => page(1)}>
                    <span className="d-nl">Next</span>›
                  </button>
                  {accepting && (
                    <button
                      type="button"
                      className="d-nbtn d-accept"
                      data-accept
                      aria-label={nextOpen ? 'Accept and next' : 'Accept'}
                      title="Save the recommended answer"
                      disabled={busy}
                      onClick={(e) => void accept(e.detail)}
                    >
                      <span className="d-nl">{nextOpen ? 'Accept & next' : 'Accept'}</span>
                      <span className="d-ns">Accept</span>
                    </button>
                  )}
                </div>
              ) : (
                <div />
              )}
              <div className="d-bact">
                {readOnly ? (
                  <span className="d-ro">Read only</span>
                ) : (
                  <>
                    {opening ? (
                      <span className="d-bstat" data-launch="opening">
                        <span className="d-spin" aria-hidden="true" />
                        Opening…
                      </span>
                    ) : ok.lastSentAt && sendCount === 0 ? (
                      <span className="d-bstat" data-launch="sent" title={`Sent to your terminal at ${clock(ok.lastSentAt)}`}>
                        <span className="d-tl">Sent to your terminal at {clock(ok.lastSentAt)}</span>
                        <span className="d-ts">Sent {clock(ok.lastSentAt)}</span>
                      </span>
                    ) : ok.lastSentAt ? (
                      <button type="button" className="d-btn primary sm" disabled={busy} onClick={() => void startFixing('start')}>
                        Send {sendCount} change{sendCount === 1 ? '' : 's'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="d-btn primary sm"
                        title={`${sendCount} change${sendCount === 1 ? '' : 's'} ready to send: card answers (recommended ones included), budget raises, connections, reflection ratings`}
                        data-send-count={sendCount}
                        disabled={busy || sendCount === 0}
                        onClick={() => void startFixing('start')}
                      >
                        Start fixing
                      </button>
                    )}
                    <button
                      type="button"
                      className="d-iconbtn"
                      aria-label="Copy prompt"
                      title="Copy prompt"
                      disabled={busy || (sendCount === 0 && !ok.lastSentAt)}
                      onClick={() => void startFixing('copy')}
                    >
                      <CopyIcon />
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Shell({ note, info, rootRef }: { note: string; info?: boolean; rootRef: RefObject<HTMLDivElement | null> }) {
  return (
    <div className="day-root" ref={rootRef}>
      <main className="d-main">
        <div className="d-col">
          <div className={`d-note ${info ? 'info' : ''}`} data-day-message>
            {note}
          </div>
        </div>
      </main>
    </div>
  )
}
