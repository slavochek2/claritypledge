// P1873: the Inbox (outreach campaign replies) and Campaigns pages — the public contract.
//
// The board never reads a reply store and never calls a model. A private command
// (KANBAN_CAMPAIGNS_CMD) prints JSON; this file is the ONLY description of what the page reads
// from it. A response that does not match is "Could not read replies", never an empty inbox.

export const VIEW_VERSION = 1

export const STATUSES = ['answer', 'answered', 'meeting', 'closed'] as const
export type LeadStatus = (typeof STATUSES)[number]
export const STATUS_LABEL: Record<LeadStatus, string> = {
  answer: 'To answer',
  answered: 'Answered',
  meeting: 'Meeting',
  closed: 'Dropped', // P1883: they said no, or the founder stops pursuing them; the stored value stays
}

export const TYPES = ['positive', 'neutral', 'negative', 'notnow'] as const
export type LeadType = (typeof TYPES)[number]
export const TYPE_LABEL: Record<LeadType, string> = {
  positive: 'Positive',
  neutral: 'Neutral',
  negative: 'Negative',
  notnow: 'Not now',
}

/** P1911: the Campaigns page's columns, in order. The command maps its own words to these. */
export const STAGES = ['draft', 'ready', 'running', 'paused', 'done'] as const
export type Stage = (typeof STAGES)[number]
export const STAGE_LABEL: Record<Stage, string> = {
  draft: 'Draft',
  ready: 'Ready',
  running: 'Running',
  paused: 'Paused',
  done: 'Done',
}

export const CAMPAIGN_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
export const LEAD_ID = /^[0-9]{1,12}$/
export const MAX_TEXT = 5000
/** P1883: a reply version travels as a command argument, so it has a fixed shape and never starts with "-". */
export const REPLY_VERSION = /^[A-Za-z0-9][A-Za-z0-9:.+_-]{0,63}$/
/** P1883: settling an unconfirmed answer. */
export const OUTCOMES = ['sent', 'not-sent'] as const
export type Outcome = (typeof OUTCOMES)[number]
/** Stands in for a hold whose code could not be read: it holds Send like any other. */
const UNREADABLE_HOLD = 'unreadable'

/** P1880: how far an answer sent from the board got. Set only by the command, never by the page. */
export const DELIVERIES = ['sending', 'sent', 'confirmed', 'read', 'not-confirmed'] as const
export type Delivery = (typeof DELIVERIES)[number]

export interface ThreadMessage {
  author: 'me' | 'them'
  at: string
  text: string
  /** the campaign message number for an automatic message, null for a typed one */
  step: number | null
  /** P1880, optional: null = not known, or not an answer of ours sent from the board */
  delivery: Delivery | null
}

export interface AssistantEntry {
  who: 'me' | 'ai'
  text: string
  /** a proposed message, offered with "Put in draft"; empty when none */
  draft?: string
  at: string
  /** P1880, optional: the command proposed it unasked, for a new reply */
  suggested?: boolean
}

export interface Lead {
  id: string
  campaign: string
  first: string
  name: string
  headline: string
  position: string | null
  company: string | null
  about: string
  mutual: number | null
  profile_url: string | null
  chat_url: string | null
  /** which campaign message they answered */
  msg: number | null
  text: string
  at: string
  status: LeadStatus
  type: LeadType | null
  draft: string | null
  thread: ThreadMessage[]
  assistant: AssistantEntry[]
  /** a send that was not confirmed: Send stays off until the command reports otherwise */
  send_state: 'not-confirmed' | null
  /** P1880, optional: where they are, as the profile states it */
  location: string | null
  /** P1880, optional: an IANA zone name; whether it is a real zone is checked where it is shown */
  timezone: string | null
  /** P1883, optional: the command's code for why Send is held. Never shown as it is; any value holds. */
  send_hold: string | null
  /** P1883, optional: which of their messages this is; Send passes it back */
  reply_version: string | null
  /** P1883, optional: the card's place, smallest first */
  card_order: number | null
}

export interface MessageNumbers {
  step: number
  sent: number
  replied: number
  positive: number
}

export interface Campaign {
  campaign: string
  meta: {
    title: string
    short: string
    status: string | null
    target_list_url: string | null
    copy_doc_url: string | null
    people_total: number | null
  }
  leads: Lead[]
  people_messaged: number
  /** when the replies were last checked; null = never checked */
  checked: string | null
  /** P1991, optional: when the last check ran. `checked` is its oldest chat, which can be much older. */
  read_at: string | null
  /** P1991, optional: how many chats that check did not refresh */
  unchecked: number
  stale: boolean
  failure: string | null
  numbers: {
    written_to: number
    replied: number
    positive: number
    meetings: number
    messages: MessageNumbers[]
    /** P1883, optional: messages one source still lacks after 24 hours; 0 when not reported */
    mismatches: { beeper_lacks: number; app_lacks: number }
  }
  /** P1883, optional: people invited by hand, not a campaign. In the Inbox, not on the Campaigns page. */
  direct: boolean
}

/** P1911: one campaign on the Campaigns page, whatever it is sent with. */
export interface BoardEntry {
  campaign: string
  title: string
  /** null = the command does not know the status */
  stage: Stage | null
  target_list_url: string | null
  copy_doc_url: string | null
}

/** P1992: how the last read of a source went. */
export const BEEPER_STATES = ['ok', 'not-open', 'connecting', 'failed'] as const
export type BeeperState = (typeof BEEPER_STATES)[number]
export const LINKED_HELPER_STATES = ['ok', 'no-answer', 'failed'] as const
export interface Sources {
  /** null: the command does not say */
  beeper: BeeperState | null
  linked_helper: (typeof LINKED_HELPER_STATES)[number] | null
}

export interface RepliesView {
  version: 1
  capabilities: { send: boolean }
  /** P1992, optional */
  sources: Sources
  /** P1883, optional: the very first answer waits for the founder to see it in LinkedIn */
  first_send: { campaign: string; lead: string } | null
  campaigns: Campaign[]
  /** P1911, optional: every campaign. Only the Campaigns page reads it, never the Inbox. */
  board: BoardEntry[]
}

// ---------------------------------------------------------------- shape check

class Shape extends Error {}
const fail = (where: string): never => {
  throw new Shape(where)
}
const obj = (v: unknown, w: string): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : fail(w)
const arr = (v: unknown, w: string): unknown[] => (Array.isArray(v) ? v : fail(w))
const str = (v: unknown, w: string): string => (typeof v === 'string' ? v : fail(w))
const strOrNull = (v: unknown, w: string): string | null => (v === null || v === undefined ? null : str(v, w))
const num = (v: unknown, w: string): number => (typeof v === 'number' && Number.isFinite(v) ? v : fail(w))
const numOrNull = (v: unknown, w: string): number | null => {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'string' && /^[0-9]{1,9}$/.test(v)) return Number(v)
  return num(v, w)
}
const bool = (v: unknown, w: string): boolean => (typeof v === 'boolean' ? v : fail(w))

function oneOf<T extends string>(list: readonly T[], v: unknown, w: string): T {
  return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fail(w)
}

// P1880: the optional fields. These never throw: one bad optional value must not turn every reply into
// "Could not read replies". A wrong type or an unknown value reads as absent.
const softText = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const softOneOf = <T extends string>(list: readonly T[], v: unknown): T | null => list.find((x) => x === v) ?? null

const softCount = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0)
const softObj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

const replyVersion = (v: unknown): string | null => (typeof v === 'string' && REPLY_VERSION.test(v) ? v : null)

/** P1883: the one optional field that fails closed. Only absent or null means "no reason to hold". */
function holdCode(l: Record<string, unknown>): string | null {
  const given = (v: unknown) => v !== null && v !== undefined
  if (given(l.send_hold)) return softText(l.send_hold) ?? UNREADABLE_HOLD
  // a version that cannot be passed on would switch the "they wrote again" check off without a word
  return given(l.reply_version) && !replyVersion(l.reply_version) ? UNREADABLE_HOLD : null
}

/** P1992: also what `beeper-check` answers with. */
export const beeperState = (v: unknown): BeeperState | null => softOneOf(BEEPER_STATES, v)

/** An assistant entry that proposes a message: the only kind with a label, "Put in draft" or "Copy". */
export const isProposal = (e: Pick<AssistantEntry, 'who' | 'draft'>): boolean => e.who === 'ai' && !!e.draft?.trim()

function parseLead(v: unknown, campaign: string): Lead {
  const l = obj(v, 'lead')
  const id = str(l.id, 'lead.id')
  if (!LEAD_ID.test(id)) fail('lead.id')
  return {
    id,
    campaign,
    first: str(l.first, 'lead.first'),
    name: str(l.name, 'lead.name'),
    headline: strOrNull(l.headline, 'lead.headline') ?? '',
    position: strOrNull(l.position, 'lead.position'),
    company: strOrNull(l.company, 'lead.company'),
    about: strOrNull(l.about, 'lead.about') ?? '',
    mutual: numOrNull(l.mutual, 'lead.mutual'),
    profile_url: strOrNull(l.profile_url, 'lead.profile_url'),
    chat_url: strOrNull(l.chat_url, 'lead.chat_url'),
    msg: numOrNull(l.msg, 'lead.msg'),
    text: str(l.text, 'lead.text'),
    at: str(l.at, 'lead.at'),
    status: oneOf(STATUSES, l.status, 'lead.status'),
    type: l.type === null || l.type === undefined ? null : oneOf(TYPES, l.type, 'lead.type'),
    draft: strOrNull(l.draft, 'lead.draft'),
    thread: arr(l.thread, 'lead.thread').map((m) => {
      const o = obj(m, 'thread')
      const author = oneOf(['me', 'them'] as const, o.author, 'thread.author')
      const step = numOrNull(o.step, 'thread.step')
      return {
        author,
        at: str(o.at, 'thread.at'),
        text: str(o.text, 'thread.text'),
        step,
        // only on our own typed answers: never on a received message or a campaign step
        delivery: author === 'me' && step === null ? softOneOf(DELIVERIES, o.delivery) : null,
      }
    }),
    assistant: arr(l.assistant ?? [], 'lead.assistant').map(parseEntry),
    send_state: l.send_state === 'not-confirmed' ? 'not-confirmed' : null,
    location: softText(l.location),
    timezone: softText(l.timezone),
    send_hold: holdCode(l),
    reply_version: replyVersion(l.reply_version),
    card_order: typeof l.card_order === 'number' && Number.isFinite(l.card_order) ? l.card_order : null,
  }
}

function parseEntry(v: unknown): AssistantEntry {
  const o = obj(v, 'assistant')
  const who = oneOf(['me', 'ai'] as const, o.who, 'assistant.who')
  const draft = strOrNull(o.draft, 'assistant.draft') ?? ''
  return {
    who,
    text: str(o.text, 'assistant.text'),
    draft,
    at: str(o.at, 'assistant.at'),
    suggested: o.suggested === true && isProposal({ who, draft }),
  }
}

function parseCampaign(v: unknown): Campaign {
  const c = obj(v, 'campaign')
  const id = str(c.campaign, 'campaign.campaign')
  if (!CAMPAIGN_ID.test(id)) fail('campaign.campaign')
  const m = obj(c.meta, 'campaign.meta')
  const n = obj(c.numbers, 'campaign.numbers')
  const gaps = softObj(n.mismatches)
  return {
    campaign: id,
    meta: {
      title: str(m.title, 'meta.title'),
      short: strOrNull(m.short, 'meta.short') ?? id,
      status: strOrNull(m.status, 'meta.status'),
      target_list_url: strOrNull(m.target_list_url, 'meta.target_list_url'),
      copy_doc_url: strOrNull(m.copy_doc_url, 'meta.copy_doc_url'),
      people_total: numOrNull(m.people_total, 'meta.people_total'),
    },
    leads: arr(c.leads, 'campaign.leads').map((l) => parseLead(l, id)),
    people_messaged: num(c.people_messaged, 'campaign.people_messaged'),
    checked: strOrNull(c.checked, 'campaign.checked'),
    read_at: typeof c.read_at === 'string' && c.read_at.trim() ? c.read_at : null,
    unchecked: softCount(c.unchecked),
    stale: bool(c.stale, 'campaign.stale'),
    failure: strOrNull(c.failure, 'campaign.failure'),
    numbers: {
      written_to: num(n.written_to, 'numbers.written_to'),
      replied: num(n.replied, 'numbers.replied'),
      positive: num(n.positive, 'numbers.positive'),
      meetings: num(n.meetings, 'numbers.meetings'),
      messages: arr(n.messages, 'numbers.messages').map((x) => {
        const o = obj(x, 'numbers.message')
        return { step: num(o.step, 'm.step'), sent: num(o.sent, 'm.sent'), replied: num(o.replied, 'm.replied'), positive: num(o.positive, 'm.positive') }
      }),
      mismatches: { beeper_lacks: softCount(gaps.beeper_lacks), app_lacks: softCount(gaps.app_lacks) },
    },
    direct: c.direct === true,
  }
}

/** P1911: optional, so nothing here throws. An entry without a valid id is skipped; the first of two with one id wins. */
function parseBoard(v: unknown): BoardEntry[] {
  const entries = new Map<string, BoardEntry>()
  for (const raw of Array.isArray(v) ? v : []) {
    const e = softObj(raw)
    const id = e.campaign
    if (typeof id !== 'string' || !CAMPAIGN_ID.test(id) || entries.has(id)) continue
    entries.set(id, { campaign: id, title: softText(e.title) ?? id, stage: softOneOf(STAGES, e.stage), target_list_url: softText(e.target_list_url), copy_doc_url: softText(e.copy_doc_url) })
  }
  return [...entries.values()]
}

/** The command's `view` output, checked field by field. null = not the shape this page reads. */
export function parseView(v: unknown): RepliesView | null {
  try {
    const o = obj(v, 'view')
    if (o.version !== VIEW_VERSION || o.ok !== true) return null
    const caps = obj(o.capabilities, 'capabilities')
    const first = softObj(o.first_send)
    const sources = softObj(o.sources)
    return {
      version: 1,
      capabilities: { send: caps.send === true },
      sources: { beeper: beeperState(sources.beeper), linked_helper: softOneOf(LINKED_HELPER_STATES, sources.linked_helper) },
      first_send: typeof first.campaign === 'string' && typeof first.lead === 'string' ? { campaign: first.campaign, lead: first.lead } : null,
      campaigns: arr(o.campaigns, 'campaigns').map(parseCampaign),
      board: parseBoard(o.board),
    }
  } catch (e) {
    if (e instanceof Shape) return null
    throw e
  }
}

export function parseEntries(v: unknown): AssistantEntry[] | null {
  try {
    const o = obj(v, 'ask')
    if (o.ok !== true) return null
    return arr(o.entries, 'entries').map(parseEntry)
  } catch (e) {
    if (e instanceof Shape) return null
    throw e
  }
}

// ---------------------------------------------------------------- links

/**
 * The only links the pages make clickable: https on an allowed host and path, parsed with URL,
 * never matched as text. Anything else is shown as plain text or not at all.
 */
export function safeLink(raw: string | null | undefined): string | null {
  if (!raw) return null
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
  const host = u.hostname.toLowerCase()
  if (host === 'www.linkedin.com' || host === 'linkedin.com') {
    return u.pathname.startsWith('/in/') || u.pathname.startsWith('/messaging/') ? u.toString() : null
  }
  if (host === 'docs.google.com') return u.toString()
  if (host === 'claude.ai') return /^\/artifact\/[A-Za-z0-9_-]+\/?$/.test(u.pathname) ? u.toString() : null // P1911
  return null
}

/** P1880: a safe link that is also on LinkedIn under this path. safeLink alone allows profile, chat and Docs. */
function linkedInLink(raw: string | null | undefined, path: '/in/' | '/messaging/'): string | null {
  const safe = safeLink(raw)
  if (!safe) return null
  const u = new URL(safe)
  return u.hostname.endsWith('linkedin.com') && u.pathname.startsWith(path) ? safe : null
}

/** The person's LinkedIn profile, or null when the link is anything else. */
export const profileLink = (raw: string | null | undefined) => linkedInLink(raw, '/in/')
/** A real LinkedIn chat, or null: the profile never stands in for it. */
export const chatLink = (raw: string | null | undefined) => linkedInLink(raw, '/messaging/')
