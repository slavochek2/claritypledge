// P1873: small pure helpers shared by the Inbox and Campaigns pages.

import type { Campaign, Lead, RepliesView } from '../../lib/replies'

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

export const DRAFT_NOT_SAVED = 'Draft not saved. Keep this tab open and type again to retry'
export const SAVE_FAILED = 'Could not save the change. Try again'
export const ALREADY_CHECKING = 'Already checking'
export const NOT_CONFIRMED = 'Not confirmed. Check the chat in LinkedIn before sending again'
export const COULD_NOT_READ = 'Could not read replies'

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
