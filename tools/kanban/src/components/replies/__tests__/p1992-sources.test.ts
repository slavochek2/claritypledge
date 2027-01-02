// P1992: which part failed, in words, and when the page looks for Beeper by itself.
import { describe, expect, it } from 'vitest'
import { fakeView } from '../../../../server/__tests__/fixtures/p1873/fake-view.mjs'
import { parseView, type Campaign, type Lead, type Sources } from '../../../lib/replies'
import { beeperAway, checkedLine, holdOf, SEND_GENERAL, sendReason } from '../util'

const view = (sources: unknown) => parseView({ ...fakeView(false), sources })
const lead = parseView(fakeView())?.campaigns[0].leads[0] as Lead
const off = (beeper: Sources['beeper'], over: Partial<Lead> = {}) =>
  holdOf({ ...lead, ...over }, { canSend: false, beeper, firstSend: false, unconfirmed: false, unseen: false })?.reason

describe('reading the field', () => {
  it('takes known states, and nothing else, without failing the view', () => {
    expect(view({ beeper: 'not-open', linked_helper: 'no-answer' })?.sources).toEqual({ beeper: 'not-open', linked_helper: 'no-answer' })
    for (const odd of [undefined, null, 'x', 7, [], { beeper: 'asleep', linked_helper: {} }, { beeper: ['ok'] }]) expect(view(odd)?.sources).toEqual({ beeper: null, linked_helper: null })
  })
  it('the page looks for Beeper only when it is known to be away', () => {
    const away = (beeper: Sources['beeper']) => beeperAway({ beeper, linked_helper: null })
    expect((['not-open', 'connecting', 'failed'] as const).map(away)).toEqual([true, true, true])
    expect([away('ok'), away(null), beeperAway(undefined)]).toEqual([false, false, false])
  })
})

describe('the words', () => {
  it('beside Send: what is wrong and what to do; as before when it is not known', () => {
    expect(off('not-open')).toBe('Beeper is not open. Open it, and sending comes back by itself.')
    expect(off('connecting')).toBe('Beeper is still connecting. Sending comes back by itself when it is ready.')
    expect(off('failed')).toBe('Beeper could not be read. Copy the answer and send it in LinkedIn.')
    expect([off(null), off('ok')]).toEqual([SEND_GENERAL, SEND_GENERAL])
  })
  it('never invites a second answer: not confirmed and already answered come first', () => {
    expect(off('not-open', { send_state: 'not-confirmed' })).toBe(sendReason('earlier-answer-not-confirmed'))
    expect(off('failed', { send_hold: 'already-answered' })).toBe(sendReason('already-answered'))
  })
  it('a refused send uses the same words', () => {
    expect(sendReason('beeper-not-open')).toBe(off('not-open'))
    expect(sendReason('beeper-connecting')).toBe(off('connecting'))
    expect(sendReason('beeper-not-read')).toBe(off('failed'))
    expect(sendReason('linked-helper-no-answer')).toBe('Linked Helper did not answer. Nothing was sent. Try again in a minute.')
    expect(sendReason('linked-helper-not-read')).toBe('Linked Helper could not be read. Nothing was sent.')
  })
  it('in the header: every part that failed, Beeper first', () => {
    const c = { checked: '2026-12-21T10:00:00Z', read_at: '2027-01-02T10:00:00Z', unchecked: 0, stale: true, failure: 'x' } as Campaign
    const line = (s?: Sources) => checkedLine([c], s).text
    expect(line({ beeper: 'not-open', linked_helper: 'ok' })).toMatch(/^Last check failed: Beeper is not open\. Checked /)
    expect(line({ beeper: 'connecting', linked_helper: 'no-answer' })).toMatch(/^Last check failed: Beeper is still connecting\. Linked Helper did not answer\. Checked /)
    for (const s of [undefined, { beeper: null, linked_helper: null }, { beeper: 'ok', linked_helper: 'ok' }] as const) expect(line(s)).toMatch(/^Last check failed\. Checked /)
  })
})
