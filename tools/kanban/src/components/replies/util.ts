// P1873: small pure helpers shared by the Inbox and Campaigns pages.

import type { Campaign, Delivery, Lead, RepliesView } from '../../lib/replies'

export const leadKey = (l: { campaign: string; id: string }) => `${l.campaign}/${l.id}`

export function shownCampaigns(view: RepliesView, filter: string): Campaign[] {
  return filter === 'all' ? view.campaigns : view.campaigns.filter((c) => c.campaign === filter)
}

export function shownLeads(view: RepliesView, filter: string): Lead[] {
  return shownCampaigns(view, filter).flatMap((c) => c.leads)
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

/** The oldest check among the shown campaigns, or null when any was never checked. */
export function checkedAt(campaigns: Campaign[]): string | null {
  let oldest: string | null = null
  for (const c of campaigns) {
    if (!c.checked) return null
    const t = Date.parse(c.checked)
    if (Number.isNaN(t)) return null
    if (oldest === null || t < Date.parse(oldest)) oldest = c.checked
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

export const DRAFT_NOT_SAVED = 'Draft not saved. Keep this tab open and type again to retry'
export const SAVE_FAILED = 'Could not save the change. Try again'
export const ALREADY_CHECKING = 'Already checking'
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
