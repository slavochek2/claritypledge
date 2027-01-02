// P1880: Inbox round two — optional contract fields, delivery marks, the Send hold, the LinkedIn icon,
// the real chat link, suggested answers, location and local time. Invented people only.
// What needs a real browser (drag, focus, clipboard, layout) is in e2e-inbox/p1880-inbox.spec.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { chatLink, parseEntries, parseView, profileLink, type AssistantEntry, type Lead } from '../../../lib/replies'
import { fakeView } from '../../../../server/__tests__/fixtures/p1873/fake-view.mjs'
import { ChatPane, type ChatProps } from '../ChatPane'
import { InboxView } from '../InboxView'
import { Assistant, PersonCard } from '../Side'
import { holdOf, localTime, sendHeld, sendReason } from '../util'

const noop = () => {}
const CHAT = 'https://www.linkedin.com/messaging/thread/x/'
const PROFILE = 'https://www.linkedin.com/in/ada-example/'
const DOC = 'https://docs.google.com/document/d/x/edit'
const me = (delivery?: unknown, over: Record<string, unknown> = {}) => ({ author: 'me', at: '2026-12-01T10:00:00.000Z', text: 'Our answer', step: null, delivery, ...over })

/** The first lead after the shape check, with raw fields as a command would print them. */
function leadOf(over: Record<string, unknown> = {}): Lead {
  const raw = JSON.parse(JSON.stringify(fakeView(true)))
  Object.assign(raw.campaigns[0].leads[0], over)
  // through JSON twice, as the server re-sends what it parsed
  const once = parseView(raw)
  if (!once) throw new Error('the view did not load')
  const twice = parseView(JSON.parse(JSON.stringify({ ok: true, ...once })))
  if (!twice) throw new Error('the re-sent view did not load')
  return twice.campaigns[0].leads[0]
}

const chat = (lead: Lead, over: Partial<ChatProps> = {}, canSend = true) =>
  renderToStaticMarkup(
    <ChatPane lead={lead} draft="hi" sending={false} hold={holdOf(lead, { canSend, firstSend: false, unconfirmed: false, unseen: false })} refusal={null} copyNote={null} draftFailed={false}
      onDraft={noop} onSend={noop} onCopy={noop} onStatus={noop} onType={noop} onBack={noop} {...over} />,
  )
const person = (over: Record<string, unknown>) => renderToStaticMarkup(<PersonCard lead={leadOf(over)} />)
const assistant = (entries: AssistantEntry[]) => renderToStaticMarkup(<Assistant entries={entries} typed="" onTyped={noop} onAsk={noop} onSeen={noop} onPutInDraft={noop} />)

describe('P1880 optional fields never break the view', () => {
  it.each([['bogus'], [42], [null], [{}], [['sent']], [true]])('delivery %j loads and is absent', (bad) => {
    const lead = leadOf({ thread: [me(bad)] })
    expect(lead.thread[0].delivery).toBeNull()
    expect(chat(lead)).not.toContain('rp-tick')
  })

  it('location and timezone of a wrong type load and are absent', () => {
    for (const bad of [7, {}, [], true, null, '', '   ']) {
      const lead = leadOf({ location: bad, timezone: bad })
      expect(lead.location).toBeNull()
      expect(lead.timezone).toBeNull()
    }
  })

  it('suggested is honoured only as true, in a view and in an ask answer', () => {
    const entry = (suggested: unknown, over = {}) => ({ who: 'ai', text: 't', draft: 'd', at: '2026-12-01T10:00:00Z', suggested, ...over })
    expect(leadOf({ assistant: [entry(true)] }).assistant[0].suggested).toBe(true)
    expect(parseEntries({ ok: true, entries: [entry(true)] })?.[0].suggested).toBe(true)
    for (const bad of ['true', 1, {}, null]) {
      expect(leadOf({ assistant: [entry(bad)] }).assistant[0].suggested).toBe(false)
      expect(parseEntries({ ok: true, entries: [entry(bad)] })?.[0].suggested).toBe(false)
    }
    // not a proposal: no text to propose, or the founder's own entry
    expect(leadOf({ assistant: [entry(true, { draft: '' })] }).assistant[0].suggested).toBe(false)
    expect(leadOf({ assistant: [entry(true, { who: 'me' })] }).assistant[0].suggested).toBe(false)
  })

  it('a required field of the wrong type still fails the shape check', () => {
    expect(() => leadOf({ text: 42 })).toThrow('did not load')
  })
})

describe('P1880 delivery marks', () => {
  it.each([
    ['sending', 'Sending'],
    ['sent', 'Handed to Beeper, not yet seen in the chat'],
    ['confirmed', 'Seen in the LinkedIn chat'],
    ['read', 'Read'],
    ['not-confirmed', 'Not confirmed. Check the chat in LinkedIn before sending again'],
  ])('%s shows its own mark and text', (delivery, text) => {
    const html = chat(leadOf({ thread: [me(delivery)] }))
    expect(html.match(/rp-tick/g)).toHaveLength(1)
    expect(html).toContain(`data-delivery="${delivery}"`)
    expect(html).toContain(`aria-label="${text}"`)
    expect(html).toContain(`title="${text}"`)
  })

  it('is ignored on a received message and on a campaign step', () => {
    const lead = leadOf({ thread: [me('confirmed', { author: 'them' }), me('confirmed', { step: 1 }), me('not-confirmed', { author: 'them' })] })
    expect(chat(lead)).not.toContain('rp-tick')
    expect(sendHeld(lead)).toBe(false)
  })

  it('our message without delivery renders as ours, with no mark', () => {
    const html = chat(leadOf({ thread: [me()] }))
    expect(html).toContain('class="rp-msg me"')
    expect(html).toContain('Our answer')
    expect(html).not.toContain('rp-tick')
  })
})

describe('P1880 the Send hold', () => {
  it.each(['sending', 'not-confirmed'])('%s in the thread holds Send with send_state null', (delivery) => {
    const lead = leadOf({ send_state: null, chat_url: CHAT, thread: [me(delivery), me('read')] })
    const html = chat(lead)
    expect(html).toMatch(/disabled=""[^>]*>Send</)
    expect(html).toContain('>Copy<')
    expect(html).toContain('Open chat')
    expect(html).toContain(sendReason('earlier-answer-not-confirmed'))
  })

  it.each(['sent', 'confirmed', 'read', 'bogus', undefined])('%s does not hold Send', (delivery) => {
    const html = chat(leadOf({ thread: [me(delivery)] }))
    expect(html).toContain('>Send<')
    expect(html).not.toMatch(/disabled=""[^>]*>Send</)
  })

  it('send_state alone still holds', () => {
    expect(sendHeld(leadOf({ send_state: 'not-confirmed' }))).toBe(true)
    expect(sendHeld(leadOf())).toBe(false)
  })

  it('while this page is sending, the button stays "Sending" and off, whatever the thread says', () => {
    const html = chat(leadOf({ thread: [me('sending')] }), { sending: true })
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Sending</)
    expect(html).not.toContain('rp-hold')
  })
})

describe('P1880 links', () => {
  it('Open chat needs a LinkedIn /messaging/ link, beside Send and beside Copy', () => {
    for (const canSend of [true, false]) {
      expect(chat(leadOf({ chat_url: CHAT }), {}, canSend)).toContain(`href="${CHAT}"`)
      for (const bad of [null, PROFILE, DOC, 'http://www.linkedin.com/messaging/thread/x/', 'https://www.linkedin.com.evil.example/messaging/x']) {
        expect(chat(leadOf({ chat_url: bad }), {}, canSend)).not.toContain('Open chat')
      }
    }
  })

  it('the icon needs a LinkedIn /in/ link and follows the name', () => {
    const html = person({ profile_url: PROFILE, name: 'Ada Example' })
    expect(html).toMatch(/Ada Example\s*<a href="https:\/\/www\.linkedin\.com\/in\/ada-example\/" target="_blank" rel="noopener noreferrer"[^>]*aria-label="LinkedIn profile of Ada Example"/)
    expect(html).not.toContain('View profile')
    for (const bad of [null, CHAT, DOC, 'http://www.linkedin.com/in/x', 'https://www.linkedin.com.evil.example/in/x', 'javascript:alert(1)']) {
      expect(person({ profile_url: bad })).not.toContain('<a ')
    }
  })

  it('a path that climbs out of /in/ is judged after the climb', () => {
    expect(profileLink('https://www.linkedin.com/in/../feed/')).toBeNull()
    expect(profileLink('https://www.linkedin.com/in/%2e%2e/messaging/x')).toBeNull()
    expect(chatLink('https://linkedin.com/messaging/thread/x/')).toBe('https://linkedin.com/messaging/thread/x/')
  })
})

describe('P1880 suggested answer', () => {
  const ai = (over: Partial<AssistantEntry>): AssistantEntry => ({ who: 'ai', text: 'Because', draft: 'Hello there', at: '2026-12-01T10:00:00Z', suggested: false, ...over })

  it('labels a suggestion in its place in the log, and offers Copy on every proposal', () => {
    const html = assistant([ai({ text: 'First' }), ai({ text: 'Second', suggested: true }), ai({ text: 'Third' })])
    expect(html.match(/Suggested answer/g)).toHaveLength(1)
    const order = ['First', 'Second', 'Suggested answer', 'Third'].map((t) => html.indexOf(t))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(html.match(/>Put in draft</g)).toHaveLength(3)
    expect(html.match(/>Copy</g)).toHaveLength(3)
    expect(html).not.toMatch(/>\s*Send\s*</)
  })

  it('an entry with nothing proposed has no label and no buttons', () => {
    for (const draft of ['', '  \n']) {
      const html = assistant([ai({ draft, suggested: true })])
      expect(html).not.toContain('Suggested answer')
      expect(html).not.toContain('>Put in draft<')
      expect(html).not.toContain('>Copy<')
    }
  })
})

describe('P1880 location and local time', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-18T13:05:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it.each([
    ['Europe/Berlin', '14:05 their time (UTC+1)'],
    ['Asia/Kolkata', '18:35 their time (UTC+5:30)'],
    ['UTC', '13:05 their time (UTC)'],
    ['America/New_York', '08:05 their time (UTC-5)'],
  ])('%s reads %s', (timezone, line) => {
    const html = person({ timezone })
    expect(html).toContain(`>${line}<`)
    expect(html).not.toContain('GMT')
  })

  it('midnight is 00, never 24', () => {
    expect(localTime('Europe/Berlin', new Date('2026-12-18T23:05:00Z'))).toBe('00:05 their time (UTC+1)')
  })

  it('an unknown zone shows no time, and the view loads', () => {
    expect(person({ timezone: 'Mars/Olympus' })).not.toContain('their time')
  })

  it('location and time show independently', () => {
    const place = person({ location: 'Berlin, Germany' })
    expect(place).toContain('>Berlin, Germany<')
    expect(place).not.toContain('their time')
    const time = person({ timezone: 'Europe/Berlin' })
    expect(time).toContain('their time')
    expect(time).not.toContain('Berlin, Germany')
  })
})

describe('P1880 today’s command output, with none of the new fields', () => {
  const view = parseView(fakeView())
  if (!view) throw new Error('fixture')
  const html = (mode: 'list' | 'board') =>
    renderToStaticMarkup(
      <InboxView view={view} filter="all" onFilter={noop} mode={mode} onMode={noop} selectedKey={null} onSelect={noop} detailOpen={false} onBack={noop}
        checking={false} note={null} onCheck={noop} unconfirmed={new Set()}
        actions={{ saveDraft: async () => true, send: async () => ({ state: 'sent' }), ask: async () => {}, askSeen: noop, onTyped: noop, setStatus: noop, setType: noop, move: noop, settle: async () => true, firstChecked: async () => {}, reload: async () => {} }} />,
    )

  it('list: the icon, no "View profile", no Open chat, no marks, no new lines', () => {
    const out = html('list')
    expect(out).toContain('LinkedIn profile of Ada Example')
    for (const absent of ['View profile', 'Open chat', 'rp-tick', 'their time', 'Suggested answer']) expect(out).not.toContain(absent)
  })

  it('board: cards have no dropdown, and say what opening one does', () => {
    const out = html('board')
    expect(out).not.toContain('Status of')
    expect(out.match(/<select/g)).toHaveLength(1) // the campaign filter
    const id = out.match(/<button[^>]*draggable="true"[^>]*aria-describedby="([^"]+)"/)?.[1]
    expect(id).toBeTruthy()
    expect(out).toContain(`id="${id}" hidden="">Opens the conversation, where you can change the status<`)
  })
})
