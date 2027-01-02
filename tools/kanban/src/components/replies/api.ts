// P1873: fetch helpers for the Inbox and Campaigns pages. Nothing received is logged or stored.

import { beeperState, parseEntries, parseView, type AssistantEntry, type BeeperState, type LeadStatus, type LeadType, type Outcome, type RepliesView, type Stage } from '../../lib/replies'

export type ViewResult = { kind: 'ok'; view: RepliesView } | { kind: 'unreadable' } | { kind: 'busy' } | { kind: 'error' }

const JSON_HEADERS = { 'Content-Type': 'application/json' }

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    return null
  }
}

function asView(body: unknown): ViewResult {
  const view = parseView(body)
  return view ? { kind: 'ok', view } : { kind: 'unreadable' }
}

export async function getView(): Promise<ViewResult> {
  try {
    const res = await fetch('/api/replies')
    const body = await readJson(res)
    if (res.status === 502 && (body as { code?: string } | null)?.code === 'shape') return { kind: 'unreadable' }
    if (!res.ok) return { kind: 'error' }
    return asView(body)
  } catch {
    return { kind: 'error' }
  }
}

export async function checkNow(): Promise<ViewResult> {
  try {
    const res = await fetch('/api/replies/check', { method: 'POST', headers: JSON_HEADERS, body: '{}' })
    const body = await readJson(res)
    if (res.status === 409 && (body as { code?: string } | null)?.code === 'busy') return { kind: 'busy' }
    if (res.status === 502 && (body as { code?: string } | null)?.code === 'shape') return { kind: 'unreadable' }
    if (!res.ok) return { kind: 'error' }
    return asView(body)
  } catch {
    return { kind: 'error' }
  }
}

/** P1992: whether Beeper is ready; null when that could not be learned now. */
export async function beeperCheck(): Promise<BeeperState | null> {
  try {
    const res = await fetch('/api/replies/beeper-check', { method: 'POST', headers: JSON_HEADERS, body: '{}' })
    return res.ok ? beeperState(((await readJson(res)) as { state?: unknown } | null)?.state) : null
  } catch {
    return null
  }
}

const leadUrl = (campaign: string, lead: string, verb: string) =>
  `/api/replies/${encodeURIComponent(campaign)}/${encodeURIComponent(lead)}/${verb}`

async function postOk(campaign: string, lead: string, verb: string, body: Record<string, string | number>): Promise<boolean> {
  try {
    const res = await fetch(leadUrl(campaign, lead, verb), { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) })
    return res.ok
  } catch {
    return false
  }
}

export const setStatus = (campaign: string, lead: string, status: LeadStatus) => postOk(campaign, lead, 'status', { status })
export const setType = (campaign: string, lead: string, type: LeadType) => postOk(campaign, lead, 'type', { type })
export const saveDraft = (campaign: string, lead: string, text: string) => postOk(campaign, lead, 'draft', { text })

export const move = (campaign: string, lead: string, from: LeadStatus, status: LeadStatus, order: number) => postOk(campaign, lead, 'move', { from, status, order })

/** P1911: a campaign dropped in another column, or given another status on its page. */
export async function setStage(campaign: string, stage: Stage): Promise<boolean> {
  try {
    const res = await fetch(`/api/replies/${encodeURIComponent(campaign)}/stage`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ stage }) })
    return res.ok
  } catch {
    return false
  }
}

/** True only when the command says it settled an answer. */
export async function resolveSend(campaign: string, lead: string, outcome: Outcome): Promise<boolean> {
  try {
    const res = await fetch(leadUrl(campaign, lead, 'resolve-send'), { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ outcome }) })
    const body = (await readJson(res)) as { changed?: unknown } | null
    return res.ok && typeof body?.changed === 'number' && body.changed > 0
  } catch {
    return false
  }
}

export async function firstSendChecked(): Promise<boolean> {
  try {
    return (await fetch('/api/replies/first-send-checked', { method: 'POST', headers: JSON_HEADERS, body: '{}' })).ok
  } catch {
    return false
  }
}

export async function ask(campaign: string, lead: string, text: string): Promise<AssistantEntry[] | null> {
  try {
    const res = await fetch(leadUrl(campaign, lead, 'ask'), { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ text }) })
    if (!res.ok) return null
    return parseEntries({ ok: true, ...((await readJson(res)) as object) })
  } catch {
    return null
  }
}

export type SendOutcome = { state: 'sent' | 'refused' | 'not-confirmed'; reason?: string }

/** Anything but a clear answer is "not-confirmed": a send is never retried or assumed. */
export async function send(campaign: string, lead: string, text: string, version: string | null): Promise<SendOutcome> {
  try {
    const res = await fetch(leadUrl(campaign, lead, 'send'), { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(version ? { text, version } : { text }) })
    const body = (await readJson(res)) as { state?: unknown; reason?: unknown } | null
    if (body?.state === 'sent') return { state: 'sent' }
    if (body?.state === 'refused') return { state: 'refused', reason: typeof body.reason === 'string' ? body.reason : undefined }
    return { state: 'not-confirmed' }
  } catch {
    return { state: 'not-confirmed' }
  }
}
