// P1873: small pure helpers shared by the Inbox and Campaigns pages.

import type { AssistantEntry, BeeperState, Campaign, Delivery, Lead, RepliesView, Sources, Stage } from '../../lib/replies'
import { safeLink, STAGES } from '../../lib/replies'

export const leadKey = (l: { campaign: string; id: string }) => `${l.campaign}/${l.id}`

export function shownCampaigns(view: RepliesView, filter: string): Campaign[] {
  return filter === 'all' ? view.campaigns : view.campaigns.filter((c) => c.campaign === filter)
}

const MINUTE_MS = 60_000
const newest = (l: Lead): number => -(Date.parse(l.at) || 0)
/** P1883: where a card stands, smallest first: where it was dropped, or else by its newest message. One scale. */
export const placeOf = (l: Lead): number => l.card_order ?? newest(l)

/** The place between two cards of a column: halfway, or a minute beyond the first or the last one. */
export function placeBetween(above: Lead | undefined, below: Lead | undefined, own: Lead): number {
  if (above && below) return (placeOf(above) + placeOf(below)) / 2
  if (below) return placeOf(below) - MINUTE_MS
  if (above) return placeOf(above) + MINUTE_MS
  return placeOf(own)
}

export function shownLeads(view: RepliesView, filter: string): Lead[] {
  return shownCampaigns(view, filter)
    .flatMap((c) => c.leads)
    .sort((a, b) => placeOf(a) - placeOf(b) || newest(a) - newest(b) || leadKey(a).localeCompare(leadKey(b)))
}


/** Some shown campaign was not checked in time, or its check failed: never shown as "no replies". */
export function notChecked(campaigns: Campaign[]): boolean {
  return campaigns.some((c) => c.stale || c.failure !== null)
}

export function formatTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export type ListSort = 'board' | 'newest' | 'waiting' | 'positive'
export const LIST_SORTS: Record<ListSort, string> = { board: 'As on the board', newest: 'Newest first', waiting: 'Waiting longest', positive: 'Positive first' }

/** Since when they wait: their first message after the founder's last own one, or null when they do not.
 *  A campaign message is no answer, nor is one that may not have gone out. */
export function waitingSince(l: Lead): string | null {
  let since: string | null = null
  for (const m of [...l.thread].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    if (m.author === 'them') since ??= m.at
    else if (m.step === null && m.delivery !== 'not-confirmed') since = null
  }
  return since
}

const TYPE_ORDER = ['positive', 'neutral', 'notnow', 'negative']

/** The list's order. Only the list: on the board the founder places the cards, and `leads` comes in that order. */
export function sortLeads(leads: Lead[], sort: ListSort): Lead[] {
  if (sort === 'board') return leads
  if (sort === 'newest') return [...leads].sort((a, b) => newest(a) - newest(b) || leadKey(a).localeCompare(leadKey(b)))
  // whoever does not wait comes after those who do, newest first
  const since = (l: Lead) => Date.parse(waitingSince(l) ?? '') || Number.MAX_SAFE_INTEGER
  const type = (l: Lead) => (l.type === null ? TYPE_ORDER.length : TYPE_ORDER.indexOf(l.type))
  // the longest waiting stands first within one type too
  return [...leads].sort((a, b) => (sort === 'positive' ? type(a) - type(b) : 0) || since(a) - since(b) || newest(a) - newest(b) || leadKey(a).localeCompare(leadKey(b)))
}

/** P1992: the parts that failed, in words, Beeper first. Empty when none did or the command does not say. */
function failedParts(s: Sources | undefined): string {
  const beeper = { 'not-open': 'Beeper is not open.', connecting: 'Beeper is still connecting.', failed: 'Beeper could not be read.' }
  const helper = { 'no-answer': 'Linked Helper did not answer.', failed: 'Linked Helper could not be read.' }
  return [s?.beeper && s.beeper !== 'ok' && beeper[s.beeper], s?.linked_helper && s.linked_helper !== 'ok' && helper[s.linked_helper]].filter(Boolean).join(' ')
}

/** One line on how fresh the list is. `warn`: something may be missing. */
export function checkedLine(campaigns: Campaign[], sources?: Sources): { text: string; warn: boolean } {
  const at = checkedAt(campaigns)
  const when = at ? `Checked ${formatTime(at)}` : 'Not checked yet'
  if (!notChecked(campaigns)) return { text: when, warn: false }
  const failed = campaigns.some((c) => c.failure !== null)
  const parts = failedParts(sources)
  const old = campaigns.reduce((n, c) => n + c.unchecked, 0)
  const more = old ? `, ${old} ${old === 1 ? 'chat' : 'chats'} not refreshed` : at && !failed ? ', may be out of date' : ''
  return { text: `${failed ? `Last check failed${parts ? `: ${parts}` : '.'} ` : ''}${when}${more}`, warn: true }
}

/** The oldest check among the shown campaigns, or null when any was never checked. */
export function checkedAt(campaigns: Campaign[]): string | null {
  let oldest: string | null = null
  for (const c of campaigns) {
    const at = c.read_at ?? c.checked
    if (!at) return null
    const t = Date.parse(at)
    if (Number.isNaN(t)) return null
    if (oldest === null || t < Date.parse(oldest)) oldest = at
  }
  return oldest
}

/** The view with one lead's draft replaced: a save the command accepted is what the page shows next. */
export function withDraft(view: RepliesView, campaign: string, id: string, text: string): RepliesView {
  return {
    ...view,
    campaigns: view.campaigns.map((c) =>
      c.campaign !== campaign ? c : { ...c, leads: c.leads.map((l) => (l.id === id ? { ...l, draft: text } : l)) },
    ),
  }
}

/**
 * Leads whose send this page could not confirm. A send that timed out leaves no trace in the view (the
 * command was killed), so the page itself keeps Send off for that lead until the page is reloaded.
 */
export function afterSend(unconfirmed: ReadonlySet<string>, key: string, state: 'sent' | 'refused' | 'not-confirmed'): ReadonlySet<string> {
  if (state !== 'not-confirmed' || unconfirmed.has(key)) return unconfirmed
  return new Set([...unconfirmed, key])
}

/** P1883: the founder settled that answer, and the command agreed. */
export const without = (unconfirmed: ReadonlySet<string>, key: string): ReadonlySet<string> => new Set([...unconfirmed].filter((k) => k !== key))

/**
 * P1880: what this page knows about its own sends, kept here because a lead's panel is rebuilt when the
 * person is reopened. `running`: the request has not returned. `unseen`: the command took the answer, and no
 * view has been read since, so the thread cannot show it yet.
 */
export type SendPhase = 'running' | 'unseen'
export type Sends = ReadonlyMap<string, SendPhase>

export function withSend(sends: Sends, key: string, phase: SendPhase | null): Sends {
  const next = new Map(sends)
  if (phase) next.set(key, phase)
  else next.delete(key)
  return next
}

/** A view was read: every answer it was missing is in it now. */
export const afterRead = (sends: Sends): Sends => new Map([...sends].filter(([, phase]) => phase === 'running'))

/**
 * P1991: a question to the assistant, kept by the page for the same reason as a send: the command goes on
 * answering after another person is opened. `answered`: the answer is in the view and nobody has looked yet.
 */
export interface Ask {
  phase: 'running' | 'answered' | 'failed'
  question: string
  /** how many assistant entries this person had when it was asked: its answer stands after them */
  had: number
  /** the founder has read that it failed: the list stops saying so, the chat still does */
  seen?: boolean
}
export type Asks = ReadonlyMap<string, Ask>

export function withAsk(asks: Asks, key: string, ask: Ask | null): Asks {
  const next = new Map(asks)
  if (ask) next.set(key, ask)
  else next.delete(key)
  return next
}

/** The founder has this person open: an answer needs no mark any more, a failure stays only in the chat. */
export function askSeen(asks: Asks, key: string): Asks {
  const a = asks.get(key)
  if (!a || a.phase === 'running' || a.seen) return asks
  return withAsk(asks, key, a.phase === 'failed' ? { ...a, seen: true } : null)
}

/** The view already holds this question and an answer to it. The command may cut a long question short. */
export function askAnswered(ask: Ask, lead: Lead | undefined): boolean {
  const since = lead?.assistant.slice(ask.had) ?? []
  const at = since.findIndex((e) => e.who === 'me' && e.text !== '' && ask.question.startsWith(e.text))
  return at >= 0 && since.slice(at + 1).some((e) => e.who === 'ai')
}

/** A view was read: a question whose answer it brought is neither running nor failed any more. */
export function settleAsks(asks: Asks, view: RepliesView): Asks {
  let next = asks
  for (const [key, a] of asks) {
    if (a.phase === 'answered') continue
    const lead = view.campaigns.flatMap((c) => c.leads).find((l) => leadKey(l) === key)
    if (askAnswered(a, lead)) next = withAsk(next, key, { phase: 'answered', question: a.question, had: a.had })
  }
  return next
}

/** A question that got no answer goes back into its box, before anything typed since: neither is lost. */
export const giveBack = (question: string, typed: string): string => (typed.trim() ? `${question}\n${typed}` : question)

/** Its answer came after all: out of the box again, unless it was changed meanwhile. What was typed since stays. */
export function takeBack(question: string, typed: string): string {
  if (typed === question) return ''
  return typed.startsWith(`${question}\n`) ? typed.slice(question.length + 1) : typed
}

/** What the people list and the board say about a question, or null. */
export function askMark(ask: Ask | undefined): string | null {
  if (!ask || ask.seen) return null
  return { running: 'Assistant is thinking', answered: 'Assistant answered', failed: 'Assistant did not answer' }[ask.phase]
}

const sameEntry = (a: AssistantEntry, b: AssistantEntry) => a.who === b.who && a.at === b.at && a.text === b.text

/** The view with an answer added. The command stores it before reporting it, so a read may already have brought it. */
export function withAnswer(view: RepliesView, campaign: string, id: string, entries: AssistantEntry[]): RepliesView {
  const add = (l: Lead): Lead => ({ ...l, assistant: [...l.assistant, ...entries.filter((e) => !l.assistant.some((x) => sameEntry(x, e)))] })
  return {
    ...view,
    campaigns: view.campaigns.map((c) => (c.campaign !== campaign ? c : { ...c, leads: c.leads.map((l) => (l.id === id ? add(l) : l)) })),
  }
}

export const DRAFT_NOT_SAVED = 'Draft not saved. Keep this tab open and type again to retry'
export const SAVE_FAILED = 'Could not save the change. Try again'
export const ALREADY_CHECKING = 'Already checking'
export const CHECK_FAILED = 'The check did not finish'
export const NOT_CONFIRMED = 'Not confirmed. Check the chat in LinkedIn before sending again'
export const COULD_NOT_READ = 'Could not read replies'
export const COPIED = 'Copied'
export const COPY_FAILED = 'Could not copy. Select the text and copy it'

/** P1880: what each delivery mark says, in its tooltip and to a screen reader. Never more than the command reported. */
export const DELIVERY_TEXT: Record<Delivery, string> = {
  sending: 'Sending',
  sent: 'Handed to Beeper, not yet seen in the chat',
  confirmed: 'Seen in the LinkedIn chat',
  read: 'Read',
  'not-confirmed': NOT_CONFIRMED,
}

/**
 * P1880: the view says an answer to this person is stuck or unconfirmed, in either field, so Send stays
 * off and the same answer cannot go out twice. The page's own timed-out sends are held by afterSend.
 */
export function sendHeld(lead: Lead): boolean {
  return lead.send_state === 'not-confirmed' || lead.thread.some((m) => m.delivery === 'sending' || m.delivery === 'not-confirmed')
}

// P1883: why Send is held, in words. The founder approved these on 2026-12-18 (they-wrote-again came with the review).
export const SEND_GENERAL = 'Sending is not possible right now. Copy the answer and send it in LinkedIn.'
const ONLY_IN_LINKEDIN = 'This chat can only be answered in LinkedIn.'
// P1992: which part is not working, and what to do. The refusals of a send use the same words.
const BEEPER_REASON: Record<Exclude<BeeperState, 'ok'>, string> = {
  'not-open': 'Beeper is not open. Open it, and sending comes back by itself.',
  connecting: 'Beeper is still connecting. Sending comes back by itself when it is ready.',
  failed: 'Beeper could not be read. Copy the answer and send it in LinkedIn.',
}
/** Why nothing can be sent to anybody. */
export const offReason = (beeper: BeeperState | null | undefined): string => (beeper && beeper !== 'ok' ? BEEPER_REASON[beeper] : SEND_GENERAL)
export const isBeeperReason = (text: string | null): boolean => text === BEEPER_REASON['not-open'] || text === BEEPER_REASON.connecting || text === BEEPER_REASON.failed
/** Beeper was not ready at the last look: the page looks again by itself. Unknown is not "not ready". */
export const beeperAway = (s: Sources | undefined): boolean => !!s?.beeper && s.beeper !== 'ok'

export const SEND_REASON: ReadonlyMap<string, string> = new Map([
  ['already-answered', 'You have answered. Move the person back to To answer to write again.'],
  ['check-the-first-answer-first', 'Check your first answer in LinkedIn first.'],
  ['earlier-answer-not-confirmed', 'Your last answer is not confirmed. Check the chat in LinkedIn.'],
  ['your-own-message-just-arrived', 'A message from you just arrived in this chat. Check again in a minute.'],
  ['chat-not-in-beeper', ONLY_IN_LINKEDIN],
  ['two-chats-in-beeper', ONLY_IN_LINKEDIN],
  ['chat-is-read-only', ONLY_IN_LINKEDIN],
  ['reply-not-in-beeper', ONLY_IN_LINKEDIN],
  ['beeper-not-open', BEEPER_REASON['not-open']],
  ['beeper-connecting', BEEPER_REASON.connecting],
  ['beeper-not-read', BEEPER_REASON.failed],
  ['linked-helper-no-answer', 'Linked Helper did not answer. Nothing was sent. Try again in a minute.'],
  ['linked-helper-not-read', 'Linked Helper could not be read. Nothing was sent.'],
  ['they-wrote-again', 'They wrote again. Read the new message first.'],
])
/** A code from the command is never shown as it is, known or not. */
export const sendReason = (code: string | null | undefined): string => SEND_REASON.get(code ?? '') ?? SEND_GENERAL

/** `first`: the founder confirms the very first answer. `settle`: the founder says whether an answer arrived. */
export interface Hold {
  reason: string
  control: 'first' | 'settle' | null
}

/**
 * Why Send is off for this person, or null. One reason, the first that applies. An answer still on its way is
 * held without the settling buttons: calling it "not in the chat" while it travels would send it twice.
 * The unconfirmed answer comes first: "copy it and send it in LinkedIn" over an answer that may have arrived would
 * double it, and a first answer that never arrived must have a "not in the chat" to press.
 */
export function holdOf(lead: Lead, o: { canSend: boolean; beeper?: BeeperState | null; firstSend: boolean; unconfirmed: boolean; unseen: boolean }): Hold | null {
  if (o.unconfirmed || o.unseen || sendHeld(lead) || lead.send_hold === 'earlier-answer-not-confirmed') {
    const onItsWay = lead.thread.some((m) => m.delivery === 'sending')
    const stuck = o.unconfirmed || lead.send_state === 'not-confirmed' || lead.thread.some((m) => m.delivery === 'not-confirmed')
    return { reason: sendReason('earlier-answer-not-confirmed'), control: stuck && !onItsWay ? 'settle' : null }
  }
  // told to "copy the answer and send it in LinkedIn", someone already answered would get a second one
  if (lead.send_hold === 'already-answered') return { reason: sendReason(lead.send_hold), control: null }
  if (!o.canSend) return { reason: offReason(o.beeper), control: null }
  if (o.firstSend || lead.send_hold === 'check-the-first-answer-first') return { reason: sendReason('check-the-first-answer-first'), control: 'first' }
  return lead.send_hold ? { reason: sendReason(lead.send_hold), control: null } : null
}

/** The text of the answer the founder is asked about. */
export const unconfirmedText = (lead: Lead): string => lead.thread.filter((m) => m.delivery === 'not-confirmed').pop()?.text ?? ''

/** Copies the text and returns the note to show. */
export async function copyText(text: string): Promise<string> {
  try {
    if (!navigator.clipboard) throw new Error('no clipboard')
    await navigator.clipboard.writeText(text)
    return COPIED
  } catch {
    return COPY_FAILED
  }
}

/** P1880: "14:05 their time (UTC+1)", or null when the zone is not one the browser knows. */
export function localTime(timezone: string, now: Date): string | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'shortOffset',
    }).formatToParts(now)
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
    // engines differ on the zero offset: "GMT" or "GMT+0"
    const offset = part('timeZoneName').replace(/^GMT(?:[+-]0)?$/, 'UTC').replace('GMT', 'UTC')
    return `${part('hour')}:${part('minute')} their time (${offset})`
  } catch {
    return null
  }
}

/** The container the page lives in at >=1200 px: bounded to its parent, never scrolling itself. */
export const PAGE_BOUND_STYLE = { height: '100%', minHeight: 0, overflow: 'hidden' } as const

/** Initials for the avatar: first and last word. */
export function initials(name: string): string {
  const w = name.trim().split(/\s+/).filter(Boolean)
  if (w.length === 0) return '?'
  // by code point, so a name that starts with an emoji never yields half a character
  const first = (x: string) => Array.from(x)[0] ?? ''
  return (first(w[0]) + (w.length > 1 ? first(w[w.length - 1]) : '')).toUpperCase()
}

export interface BoardCard {
  id: string
  title: string
  stage: Stage | null
  links: { target: string | null; copy: string | null }
  /** set when the campaign has replies and numbers */
  tracked: Campaign | null
}

const links = (x: { target_list_url: string | null; copy_doc_url: string | null }) => ({ target: safeLink(x.target_list_url), copy: safeLink(x.copy_doc_url) })

/** P1911: every campaign once. One the command left off its board still gets a card, so none disappears. */
export function boardCards(view: RepliesView): BoardCard[] {
  const tracked = new Map(view.campaigns.map((c) => [c.campaign, c]))
  const listed = new Set(view.board.map((b) => b.campaign))
  return [
    ...view.board.map((b) => ({ id: b.campaign, title: b.title, stage: b.stage, links: links(b), tracked: tracked.get(b.campaign) ?? null })),
    ...view.campaigns
      .filter((c) => !listed.has(c.campaign))
      .map((c) => ({ id: c.campaign, title: c.meta.title, stage: STAGES.find((s) => s === c.meta.status?.toLowerCase()) ?? null, links: links(c.meta), tracked: c })),
  ].filter((c) => !c.tracked?.direct) // P1883: people invited by hand have no campaign numbers
}

/** The view with one campaign in another column. One the command left off its board gets an entry, so it can move too. */
export function withStage(view: RepliesView, id: string, stage: Stage | null): RepliesView {
  if (view.board.some((b) => b.campaign === id)) return { ...view, board: view.board.map((b) => (b.campaign === id ? { ...b, stage } : b)) }
  const c = view.campaigns.find((x) => x.campaign === id)
  if (!c) return view
  const { title, target_list_url, copy_doc_url } = c.meta
  return { ...view, board: [...view.board, { campaign: id, title, stage, target_list_url, copy_doc_url }] }
}
