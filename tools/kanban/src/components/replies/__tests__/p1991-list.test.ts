// P1991: the list's order, and the line that says how fresh it is.
import { describe, expect, it } from 'vitest'
import type { Campaign, Lead } from '../../../lib/replies'
import { checkedLine, sortLeads, waitingSince } from '../util'

const msg = (author: 'me' | 'them', day: number, step: number | null = null) => ({ author, at: `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`, text: 'x', step, delivery: null })
const lead = (id: string, type: Lead['type'], thread: ReturnType<typeof msg>[]) => ({ id, campaign: 'c', type, at: thread[thread.length - 1].at, thread }) as unknown as Lead

describe('the order of the list', () => {
  // wrote first on the 2nd and again on the 20th; the campaign's own next message in between is no answer
  const early = lead('early', 'negative', [msg('me', 1, 1), msg('them', 2), msg('me', 5, 2), msg('them', 20)])
  const late = lead('late', 'positive', [msg('me', 1, 1), msg('them', 10)])
  // was answered by hand on the 12th, and waits since the 15th
  const again = lead('again', 'positive', [msg('them', 1), msg('me', 12), msg('them', 15)])

  // answered by hand, long ago: does not wait
  const done = lead('done', 'positive', [msg('them', 1), msg('me', 3)])

  it('an answer that may not have gone out does not end the wait', () => {
    const l = lead('x', null, [msg('them', 2), { ...msg('me', 4), delivery: 'not-confirmed' as never }, msg('them', 9)])
    expect(waitingSince(l)?.slice(8, 10)).toBe('02')
    expect(waitingSince(done)).toBeNull()
  })

  it('waits since their first message that was not answered', () => {
    expect([early, late, again].map((l) => waitingSince(l)?.slice(8, 10))).toEqual(['02', '10', '15'])
  })

  it('sorts by longest waiting, by type, by newest, or leaves the order of the board', () => {
    const ids = (s: Parameters<typeof sortLeads>[1]) => sortLeads([done, late, again, early], s).map((l) => l.id)
    expect(ids('waiting')).toEqual(['early', 'late', 'again', 'done'])
    expect(ids('positive')).toEqual(['late', 'again', 'done', 'early'])
    expect(ids('newest')).toEqual(['early', 'again', 'late', 'done'])
    expect(ids('board')).toEqual(['done', 'late', 'again', 'early'])
  })
})

describe('how fresh the list is', () => {
  const c = (over: Partial<Campaign>) => ({ checked: '2026-12-21T10:00:00Z', read_at: '2027-01-02T10:00:00Z', unchecked: 0, stale: false, failure: null, ...over }) as Campaign

  it('gives the time of the check, not of its oldest chat, and counts the chats it did not refresh', () => {
    expect(checkedLine([c({})]).text).toMatch(/^Checked .*2/)
    expect(checkedLine([c({})]).text).not.toContain('21')
    expect(checkedLine([c({ stale: true, unchecked: 33 })])).toMatchObject({ warn: true, text: expect.stringContaining('33 chats not refreshed') })
    expect(checkedLine([c({ stale: true, unchecked: 1 })]).text).toContain('1 chat not refreshed')
  })

  it('says when a check failed or never ran', () => {
    expect(checkedLine([c({ failure: 'x' })])).toMatchObject({ warn: true, text: expect.stringContaining('Last check failed') })
    expect(checkedLine([c({ stale: true, read_at: null, checked: null })])).toEqual({ warn: true, text: 'Not checked yet' })
  })
})
