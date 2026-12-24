// P1883: Inbox round three — one set of buttons, reasons in words, the order of cards, people invited by hand.
// Invented people only. Drag, settling, and what a phone shows are in e2e-inbox/p1883-inbox.spec.ts.
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseView, type Lead, type RepliesView } from '../../../lib/replies'
import { fakeView } from '../../../../server/__tests__/fixtures/p1873/fake-view.mjs'
import { CampaignsView } from '../CampaignsPage'
import { ChatPane, type ChatProps } from '../ChatPane'
import { holdOf, placeBetween, SEND_GENERAL, SEND_REASON, sendReason, shownLeads, unconfirmedText } from '../util'

const noop = () => {}
 
function viewOf(mutate: (raw: any) => void = noop): RepliesView {
  const raw = JSON.parse(JSON.stringify(fakeView(true)))
  mutate(raw)
  // through JSON twice, as the server re-sends what it parsed
  const view = parseView(JSON.parse(JSON.stringify({ ok: true, ...parseView(raw) })))
  if (!view) throw new Error('the view did not load')
  return view
}
const leadOf = (over: Record<string, unknown> = {}): Lead => viewOf((raw) => Object.assign(raw.campaigns[0].leads[0], over)).campaigns[0].leads[0]
const hold = (lead: Lead, over = {}) => holdOf(lead, { canSend: true, firstSend: false, unconfirmed: false, unseen: false, ...over })
const chat = (lead: Lead, over: Partial<ChatProps> = {}) =>
  renderToStaticMarkup(
    <ChatPane lead={lead} draft="hi" sending={false} hold={hold(lead)} refusal={null} copyNote={null} draftFailed={false}
      onDraft={noop} onSend={noop} onCopy={noop} onStatus={noop} onType={noop} onBack={noop} {...over} />,
  )
const me = (delivery: string, text = 'Our answer') => ({ author: 'me', at: '2026-12-01T10:00:00.000Z', text, step: null, delivery })
const CHAT = 'https://www.linkedin.com/messaging/thread/x/'

describe('why Send is held', () => {
  it.each([...SEND_REASON])('%s is shown as its sentence, never as the code', (code, text) => {
    const html = chat(leadOf({ send_hold: code }))
    expect(html).toContain(text)
    expect(html).not.toContain(code)
    expect(html).toMatch(/disabled=""[^>]*>Send</)
  })

  it.each([['something-new'], [42], [{}], [''], [false], ['constructor']])('send_hold %j loads, holds Send and shows the general sentence', (bad) => {
    const html = chat(leadOf({ send_hold: bad }))
    expect(html).toContain(SEND_GENERAL)
    expect(html).toMatch(/disabled=""[^>]*>Send</)
    expect(html).not.toContain('something-new')
  })

  it('null or absent adds no hold and lifts none', () => {
    for (const send_hold of [null, undefined]) {
      expect(hold(leadOf({ send_hold }))).toBeNull()
      expect(hold(leadOf({ send_hold, send_state: 'not-confirmed' }))?.control).toBe('settle')
    }
  })

  it('a reply version that cannot be passed on holds Send; absent or null does not', () => {
    expect(leadOf({ reply_version: '2026-12-01T09:00:00.000Z' }).reply_version).toBe('2026-12-01T09:00:00.000Z')
    for (const ok of [null, undefined]) expect(hold(leadOf({ reply_version: ok }))).toBeNull()
    for (const bad of [7, {}, '', '--help', 'a b']) expect(hold(leadOf({ reply_version: bad }))).toEqual({ reason: SEND_GENERAL, control: null })
  })

  it('a refusal after the click shows words too', () => {
    expect(chat(leadOf(), { refusal: sendReason('they-wrote-again') })).toContain('They wrote again. Read the new message first.')
    expect(sendReason('whatever')).toBe(SEND_GENERAL)
    expect(sendReason(undefined)).toBe(SEND_GENERAL)
  })

  it('an unconfirmed answer comes before everything else, so it is never advised to be sent again by hand', () => {
    const stuck = leadOf({ thread: [me('not-confirmed')], send_hold: 'check-the-first-answer-first' })
    for (const over of [{}, { canSend: false }, { firstSend: true }]) expect(hold(stuck, over)).toEqual({ reason: sendReason('earlier-answer-not-confirmed'), control: 'settle' })
    expect(hold(leadOf(), { canSend: false, unconfirmed: true })?.control).toBe('settle')
  })

  it('someone already answered is never advised to be answered by hand', () => {
    expect(hold(leadOf({ send_hold: 'already-answered' }), { canSend: false })?.reason).toBe(sendReason('already-answered'))
    expect(hold(leadOf({ send_hold: 'already-answered', thread: [me('not-confirmed')] }), { canSend: false })?.control).toBe('settle')
    expect(hold(leadOf(), { canSend: false })?.reason).toBe(SEND_GENERAL)
  })

  it('an answer still on its way cannot be settled', () => {
    for (const lead of [leadOf({ thread: [me('sending')] }), leadOf({ thread: [me('not-confirmed'), me('sending')] })]) {
      expect(hold(lead, { unconfirmed: true })).toEqual({ reason: sendReason('earlier-answer-not-confirmed'), control: null })
    }
    expect(hold(leadOf(), { unseen: true })?.control).toBeNull()
  })

  it('the first answer holds everyone, names who got it, and links only a real chat', () => {
    const other = leadOf({ name: 'Flo Example', chat_url: CHAT })
    const h = hold(leadOf(), { firstSend: true })
    const html = chat(leadOf(), { hold: h, firstSend: other })
    expect(html).toContain(`href="${CHAT}"`)
    expect(html).toContain('Flo Example')
    expect(html).toContain('>It arrived<')
    expect(chat(leadOf(), { hold: h, firstSend: { ...other, chat_url: null } })).not.toContain('href="https://www.linkedin.com/messaging')
    // the person is gone from the view: the button still works
    expect(chat(leadOf(), { hold: h, firstSend: null })).toContain('>It arrived<')
  })
})

describe('the same buttons for everyone', () => {
  it('Send, Copy, Open chat in this order, in every status, held or not', () => {
    for (const status of ['answer', 'answered', 'meeting', 'closed']) {
      for (const send_hold of [null, 'already-answered', 'new']) {
        const html = chat(leadOf({ status, send_hold, chat_url: CHAT }))
        const actions = html.slice(html.indexOf('rp-actions'))
        expect([...actions.matchAll(/>(Send|Copy|Open chat)</g)].map((m) => m[1])).toEqual(['Send', 'Copy', 'Open chat'])
        expect(html.match(/rp-btn-primary/g)).toHaveLength(1)
      }
    }
  })

  it('the text of the unconfirmed answer is the last one', () => {
    expect(unconfirmedText(leadOf({ thread: [me('not-confirmed', 'one'), me('not-confirmed', 'two'), me('confirmed', 'three')] }))).toBe('two')
    expect(unconfirmedText(leadOf())).toBe('')
  })
})

describe('the order of cards', () => {
  const at = (iso: string, card_order?: unknown) => leadOf({ at: iso, card_order })
  const a = at('2026-12-01T10:00:00Z')
  const b = at('2026-12-01T09:00:00Z')

  it('newest first across campaigns, and a placed card where it was put', () => {
    const view = viewOf((raw) => {
      const second = JSON.parse(JSON.stringify(raw.campaigns[0]))
      second.campaign = 'second'
      for (const l of second.leads) l.campaign = 'second'
      raw.campaigns.push(second)
      raw.campaigns.forEach((c: { leads: { at: string }[] }, i: number) => c.leads.forEach((l, j) => (l.at = `2026-12-0${1 + j}T0${i}:00:00Z`)))
      raw.campaigns[1].leads[0].card_order = -Date.parse('2026-12-03T00:30:00Z')
    })
    expect(shownLeads(view, 'all').map((l) => `${l.campaign[0]}${l.id}`)).toEqual(['s1003', 't1003', 's1002', 's1000', 't1002', 's1001', 't1001', 't1000'])
    expect(shownLeads(view, 'second').map((l) => l.id)).toEqual(['1003', '1002', '1000', '1001'])
  })

  it('a drop lands between its neighbours, or a minute beyond the end', () => {
    const [x, y] = [-Date.parse(a.at), -Date.parse(b.at)]
    expect(placeBetween(a, b, a)).toBe((x + y) / 2)
    expect(placeBetween(undefined, a, b)).toBe(x - 60_000)
    expect(placeBetween(b, undefined, a)).toBe(y + 60_000)
    expect(placeBetween(undefined, undefined, a)).toBe(x)
  })

  it('a place or a time that cannot be read never breaks the order', () => {
    for (const bad of ['1', null, {}, [1]]) expect(leadOf({ card_order: bad }).card_order).toBeNull()
    const view = viewOf((raw) => {
      raw.campaigns[0].leads[0].at = 'not a time'
      raw.campaigns[0].leads[1].at = '2026-12-05T10:00:00Z'
    })
    expect(shownLeads(view, 'all').map((l) => l.id)).toEqual(['1001', '1002', '1003', '1000'])
  })

  it('the job title is still the job title', () => {
    expect(leadOf({ card_order: 5 }).position).toBe('Head of Things')
  })
})

describe('the Campaigns page', () => {
  const page = (view: RepliesView, openId: string | null = null) => renderToStaticMarkup(<CampaignsView onMove={noop} view={view} openId={openId} onOpen={noop} onOpenInbox={noop} />)

  it('leaves out people invited by hand, also when nothing else is there', () => {
    const view = viewOf((raw) => {
      raw.campaigns[0].direct = true
      raw.campaigns[0].meta.title = 'By hand title'
    })
    expect(view.campaigns[0].direct).toBe(true)
    for (const openId of [null, 'test-campaign']) {
      expect(page(view, openId)).not.toContain('By hand title')
      expect(page(view, openId)).toContain('No campaigns yet')
    }
    expect(shownLeads(view, 'all')).toHaveLength(4)
    const odd = viewOf((raw) => (raw.campaigns[0].direct = 'yes'))
    expect(odd.campaigns[0].direct).toBe(false)
    expect(page(odd)).toContain('Test campaign')
  })

  it('says which messages a source lacks, only above zero, each count by itself', () => {
    const gaps = (mismatches: unknown) => page(viewOf((raw) => (raw.campaigns[0].numbers.mismatches = mismatches)))
    expect(gaps({ beeper_lacks: 2, app_lacks: 1 })).toContain('Messages missing after 24 hours: 2 in Beeper, 1 in the campaign app')
    expect(gaps({ beeper_lacks: 'x', app_lacks: 3 })).toContain('hours: 3 in the campaign app')
    for (const none of [undefined, null, 7, {}, { beeper_lacks: 0, app_lacks: 0 }, { beeper_lacks: -1, app_lacks: 1.5 }]) expect(gaps(none)).not.toContain('missing after')
  })
})

describe('first_send', () => {
  it('is read only whole', () => {
    expect(viewOf((raw) => (raw.first_send = { campaign: 'a', lead: '1' })).first_send).toEqual({ campaign: 'a', lead: '1' })
    for (const bad of [undefined, null, 'x', {}, { campaign: 'a' }, { campaign: 1, lead: '1' }]) expect(viewOf((raw) => (raw.first_send = bad)).first_send).toBeNull()
  })
})
