// P1873: the Inbox and Campaigns pages — escaping, links, Send gating, banner, assistant, bounds.
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseView, type RepliesView } from '../../../lib/replies'
import { fakeView } from '../../../../server/__tests__/fixtures/p1873/fake-view.mjs'
import { InboxView, type InboxViewProps } from '../InboxView'
import { PAGE_BOUND_STYLE } from '../util'
import { CampaignDetail, CampaignsView } from '../CampaignsPage'
import { Assistant } from '../Side'
import { afterSend, checkedAt, DRAFT_NOT_SAVED, initials, SEND_GENERAL, sendReason, withDraft } from '../util'
import { ChatPane } from '../ChatPane'
import type { LeadActions } from '../LeadPanel'

const noop = () => {}
const actions: LeadActions = {
  saveDraft: async () => true,
  send: async () => ({ state: 'sent' }),
  ask: async () => [],
  setStatus: noop,
  setType: noop,
  move: noop,
  settle: async () => true,
  firstChecked: async () => {},
  reload: async () => {},
}

function viewOf(mutate: (raw: any) => void = () => {}, canSend = false): RepliesView {
  const raw = JSON.parse(JSON.stringify(fakeView(canSend)))
  mutate(raw)
  const v = parseView(raw)
  if (!v) throw new Error('fixture did not parse')
  return v
}

function inbox(view: RepliesView, over: Partial<InboxViewProps> = {}): string {
  return renderToStaticMarkup(
    <InboxView
      view={view}
      filter="all"
      onFilter={noop}
      mode="list"
      onMode={noop}
      selectedKey={null}
      onSelect={noop}
      detailOpen={false}
      onBack={noop}
      checking={false}
      note={null}
      onCheck={noop}
      actions={actions}
      unconfirmed={new Set()}
      {...over}
    />,
  )
}

describe('P1873 Inbox page', () => {
  it('renders HTML in a reply, a thread and an assistant entry as literal text', () => {
    const html = inbox(
      viewOf((raw) => {
        const l = raw.campaigns[0].leads[0]
        l.text = '<b>x</b>'
        l.thread[1].text = '<script>alert(1)</script>'
        l.assistant = [{ who: 'ai', text: '<b>x</b>', draft: '<script>y</script>', at: '2026-12-01T10:00:00Z' }]
      }),
    )
    expect(html).not.toContain('<b>x</b>')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(html).toContain('&lt;script&gt;')
  })

  it.each(['https://www.linkedin.com.evil.example/in/x', 'javascript:alert(1)', 'http://www.linkedin.com/in/x'])('makes no anchor for %s', (url) => {
    const html = inbox(viewOf((raw) => (raw.campaigns[0].leads[0].profile_url = url)))
    expect(html).not.toContain('evil.example')
    expect(html).not.toContain('javascript:')
    // P1880: the profile link is the LinkedIn icon now, named for the person
    expect(html).not.toContain('LinkedIn profile of Ada Example')
  })

  it('links a good profile with noopener and a new tab', () => {
    const html = inbox(viewOf())
    expect(html).toMatch(/<a href="https:\/\/www\.linkedin\.com\/in\/[^"]+" target="_blank" rel="noopener noreferrer"/)
  })

  // P1883: Send keeps its place and is off with a reason, where it used to give way to Copy
  it('Send is on only when capabilities.send is true', () => {
    const send = /<button[^>]*class="rp-btn rp-btn-primary"([^>]*)>Send</
    const on = inbox(viewOf((raw) => (raw.campaigns[0].leads[0].draft = 'Hi'), true))
    expect(on.match(send)?.[1]).not.toContain('disabled')
    const off = inbox(viewOf((raw) => (raw.campaigns[0].leads[0].draft = 'Hi'), false))
    expect(off.match(send)?.[1]).toContain('disabled')
    expect(off).toContain(SEND_GENERAL)
    for (const html of [on, off]) expect(html).toContain('>Copy<')
  })

  it('shows Copy and Open chat when send is off and the lead has a chat link', () => {
    const html = inbox(viewOf((raw) => (raw.campaigns[0].leads[0].chat_url = 'https://www.linkedin.com/messaging/thread/x/')))
    expect(html).toContain('Open chat')
    expect(html).toContain('>Copy<')
  })

  it('holds Send and says why for a not-confirmed answer', () => {
    const html = inbox(viewOf((raw) => (raw.campaigns[0].leads[0].send_state = 'not-confirmed'), true))
    expect(html).toMatch(/disabled=""[^>]*>Send</)
    expect(html).toContain(sendReason('earlier-answer-not-confirmed'))
  })

  it('shows the banner and not the empty state for a stale campaign', () => {
    const html = inbox(
      viewOf((raw) => {
        raw.campaigns[0].stale = true
        raw.campaigns[0].leads = []
      }),
    )
    expect(html).toContain('Replies not checked')
    expect(html).not.toContain('No replies yet')
  })

  it('shows the banner for a failure and the empty state only when fresh and empty', () => {
    expect(inbox(viewOf((raw) => (raw.campaigns[0].failure = 'x')))).toContain('Replies not checked')
    const empty = inbox(viewOf((raw) => (raw.campaigns[0].leads = [])))
    expect(empty).toContain('No replies yet')
    expect(empty).not.toContain('Replies not checked')
  })

  it('renders Put in draft for an ai entry with a draft, and no Send in the assistant', () => {
    const html = inbox(
      viewOf((raw) => {
        raw.campaigns[0].leads[0].status = 'answer'
        raw.campaigns[0].leads[0].assistant = [{ who: 'ai', text: 'Try this', draft: 'Hello there', at: '2026-12-01T10:00:00Z' }]
      }, true),
    )
    expect(html).toContain('Put in draft')
    const assistant = html.slice(html.indexOf('aria-label="Assistant"'))
    expect(assistant).not.toMatch(/>\s*Send\s*</)
    // founder, 2026-12-18: no ready-made questions, only the box to type in
    expect(assistant).not.toContain('Make it shorter')
    expect(assistant).not.toContain('Answer their question')
    expect(assistant).toContain('aria-label="Ask the assistant"')
  })

  it('has exactly one filled primary button in the list view', () => {
    expect(inbox(viewOf(() => {}, true)).match(/rp-btn-primary/g)).toHaveLength(1)
  })

  it('uses a height-bounded page container that does not scroll, with scrolling inner panes', () => {
    expect(PAGE_BOUND_STYLE).toMatchObject({ height: '100%', minHeight: 0, overflow: 'hidden' })
    const html = inbox(viewOf())
    expect(html).toContain('class="rp"')
    expect(html).toMatch(/style="[^"]*height:100%[^"]*overflow:hidden/)
    const css = readFileSync(fileURLToPath(new URL('../replies.css', import.meta.url)), 'utf8')
    for (const sel of ['.rp-list', '.rp-thread, .rp-alog']) {
      const rule = css.split('}').find((r) => r.trim().startsWith(sel)) ?? ''
      expect(rule).toContain('overflow-y: auto')
      expect(rule).toContain('min-height: 0')
    }
    expect(css).toContain('grid-template-columns: 300px minmax(0, 1fr) 340px')
  })

  it('board view has the four columns', () => {
    const html = inbox(viewOf(), { mode: 'board' })
    for (const label of ['To answer', 'Answered', 'Meeting', 'Dropped']) expect(html).toContain(`aria-label="${label}"`)
  })

  it('offers "← All replies" for the narrow single-lead view', () => {
    expect(inbox(viewOf(), { detailOpen: true })).toContain('← All replies')
  })
})

describe('P1873 Campaigns detail', () => {
  const html = (mutate?: (raw: any) => void) => {
    const view = viewOf(mutate)
    return renderToStaticMarkup(<CampaignDetail campaign={view.campaigns[0]} onBack={noop} onOpenInbox={noop} />)
  }

  it('shows the four tiles, the results table and the link, and no message texts', () => {
    const out = html()
    for (const label of ['Written to', 'Replied', 'Positive', 'Meetings', 'Results by message', 'See replies in the inbox', 'Target list']) {
      expect(out).toContain(label)
    }
    expect(out).toContain('href="https://docs.google.com/spreadsheets/d/x/edit"')
    expect(out).not.toContain('Copy document')
    expect(out).not.toContain('Hello from')
    expect(out).not.toContain('Invitation text')
  })

  it('omits a link that is not allowed', () => {
    const out = html((raw) => (raw.campaigns[0].meta.target_list_url = 'https://evil.example/x'))
    expect(out).not.toContain('evil.example')
    expect(out).not.toContain('Target list')
  })
})

describe('review fixes (round 1)', () => {
  it('a send the page could not confirm keeps Send off for that lead, whatever the next view says', () => {
    const view = viewOf((raw) => (raw.campaigns[0].leads[0].draft = 'Hi'), true)
    const first = view.campaigns[0].leads[0]
    const key = `${first.campaign}/${first.id}`
    const held = afterSend(new Set(), key, 'not-confirmed')
    expect(held.has(key)).toBe(true)
    // the re-read view has no send_state (the killed command recorded nothing)
    expect(first.send_state).toBeNull()
    const out = inbox(view, { selectedKey: key, unconfirmed: held })
    expect(out).toContain(sendReason('earlier-answer-not-confirmed'))
    expect(out).toMatch(/disabled=""[^>]*>Send</)
    // control: without the page's record, the same view offers Send
    expect(inbox(view, { selectedKey: key })).not.toMatch(/disabled=""[^>]*>Send</)
  })

  it('afterSend only adds on not-confirmed', () => {
    const s = new Set(['a/1'])
    expect(afterSend(s, 'b/2', 'sent')).toBe(s)
    expect(afterSend(s, 'b/2', 'refused')).toBe(s)
    expect(afterSend(s, 'a/1', 'not-confirmed')).toBe(s)
  })

  it('a saved draft lands in the page view for that lead only', () => {
    const view = viewOf()
    const [a, b] = view.campaigns[0].leads
    const next = withDraft(view, a.campaign, a.id, 'newer text')
    expect(next.campaigns[0].leads[0].draft).toBe('newer text')
    expect(next.campaigns[0].leads[1].draft).toBe(b.draft)
    expect(view.campaigns[0].leads[0].draft).toBe(a.draft) // not mutated
  })

  it('checkedAt compares times, not strings', () => {
    const view = viewOf()
    const c = view.campaigns[0]
    const late = { ...c, checked: '2026-12-01T10:00:00.5Z' }
    const early = { ...c, checked: '2026-12-01T11:00:00+02:00' } // 09:00Z, sorts after as a string
    expect(checkedAt([late, early])).toBe(early.checked)
  })

  it('the assistant shows no Ask button until something is typed', () => {
    const out = renderToStaticMarkup(<Assistant entries={[]} asking={false} failed={false} onAsk={async () => true} onPutInDraft={noop} />)
    expect(out).not.toMatch(/>Ask</)
  })

  it('an empty campaign list says so', () => {
    const view = viewOf((raw) => (raw.campaigns = []))
    const out = renderToStaticMarkup(<CampaignsView view={view} openId={null} onOpen={noop} onOpenInbox={noop} />)
    expect(out).toContain('No campaigns yet')
  })

  it('on a phone the board is one column under another, with no sideways scroll', () => {
    const css = readFileSync(fileURLToPath(new URL('../replies.css', import.meta.url)), 'utf8')
    const phone = css.slice(css.indexOf('@media (max-width: 739px)'))
    expect(phone).toMatch(/\.rp-board \{[^}]*grid-template-columns: minmax\(0, 1fr\)/)
    expect(phone).not.toMatch(/repeat\(4, 240px\)/)
    // rows size to their cards (round 3 clipped each column after its first card)
    expect(phone).toMatch(/\.rp-board \{[^}]*grid-auto-rows: max-content/)
    expect(phone).toMatch(/\.rp\[data-detail="true"\] \.rp-head \{ display: none; \}/)
    expect(phone).toMatch(/\.rp\[data-detail="true"\] \.rp-phone-note \{ display: block; \}/)
  })
})

describe('review fixes (round 2)', () => {
  const chat = (over: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      <ChatPane lead={viewOf().campaigns[0].leads[0]} draft="hi" sending={false} hold={null} refusal={null}
        copyNote={null} draftFailed={false} onDraft={noop} onSend={noop} onCopy={noop} onStatus={noop} onType={noop} onBack={noop} {...over} />,
    )

  it('a draft that did not save says so', () => {
    expect(chat()).not.toContain(DRAFT_NOT_SAVED)
    expect(chat({ draftFailed: true })).toContain(DRAFT_NOT_SAVED)
  })

  it('the draft and the question boxes stop at the server limit', () => {
    expect(chat()).toMatch(/aria-label="Draft"[^>]*maxLength="5000"|maxLength="5000"[^>]*aria-label="Draft"/)
    const a = renderToStaticMarkup(<Assistant entries={[]} asking={false} failed={false} onAsk={async () => true} onPutInDraft={noop} />)
    expect(a).toContain('maxLength="5000"')
  })
})

describe('review fixes (round 4)', () => {
  it('the phone header hides only where the chat and its back button are shown', () => {
    const view = viewOf()
    expect(inbox(view, { detailOpen: true, mode: 'list' })).toContain('data-detail="true"')
    expect(inbox(view, { detailOpen: true, mode: 'board' })).toContain('data-detail="false"')
    const empty = viewOf((raw) => (raw.campaigns[0].leads = []))
    expect(inbox(empty, { detailOpen: true, mode: 'list' })).not.toContain('data-detail="true"')
  })

  it('a note reaches the phone view while a person is open', () => {
    const out = inbox(viewOf(), { detailOpen: true, note: 'Could not save the change. Try again' })
    expect(out).toMatch(/rp-phone-note[^>]*>Could not save the change/)
  })
})

describe('P1873 restyle helpers', () => {
  it('initials take the first and last word, by code point', () => {
    expect(initials('Ada Lovelace')).toBe('AL')
    expect(initials('Ada Byron Lovelace')).toBe('AL')
    expect(initials('cher')).toBe('C')
    expect(initials('   ')).toBe('?')
    expect(initials('🚀 Ada')).toBe('🚀A')
  })

  it('a campaign with no links shows no empty links card', () => {
    const view = viewOf((raw) => {
      raw.campaigns[0].meta.target_list_url = null
      raw.campaigns[0].meta.copy_doc_url = null
    })
    const id = view.campaigns[0].campaign
    const out = renderToStaticMarkup(<CampaignsView view={view} openId={id} onOpen={noop} onOpenInbox={noop} />)
    expect(out).not.toContain('rp-links')
  })
  // P1911: on the board the column says the status, so the pill is on the detail view only
  it('a running campaign reads green, any other status grey, none shows no pill', () => {
    const render = (status: string | null) => {
      const view = viewOf((raw) => (raw.campaigns[0].meta.status = status))
      return renderToStaticMarkup(<CampaignsView view={view} openId="test-campaign" onOpen={noop} onOpenInbox={noop} />)
    }
    expect(render('running')).toContain('rp-pill rp-pill-run')
    expect(render('finished')).toContain('rp-pill rp-pill-fin')
    expect(render(null)).not.toContain('rp-pill')
  })

  it('list rows carry the type pill and the campaign tag', () => {
    const html = inbox(viewOf())
    expect(html).toMatch(/rp-type rp-type-(positive|neutral|negative|notnow)/)
    expect(html).toContain('class="rp-tag"')
  })
})
