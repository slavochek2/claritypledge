// P1911: every campaign on the Campaigns page, as a board by status. Invented campaigns only.
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseView, STAGES, type RepliesView } from '../../../lib/replies'
import { fakeView } from '../../../../server/__tests__/fixtures/p1873/fake-view.mjs'
import { CampaignsView } from '../CampaignsPage'
import { boardCards, shownCampaigns, shownLeads } from '../util'

const noop = () => {}
const SHEET = 'https://docs.google.com/spreadsheets/d/list/edit'
const viewWith = (board: unknown, mutate: (raw: any) => void = () => {}): RepliesView => {
  const raw = { ...JSON.parse(JSON.stringify(fakeView())), board }
  mutate(raw)
  const v = parseView(raw)
  if (!v) throw new Error('the view did not parse')
  return v
}
const page = (view: RepliesView, openId: string | null = null) =>
  renderToStaticMarkup(<CampaignsView view={view} openId={openId} onOpen={noop} onOpenInbox={noop} />)
/** The markup of one column. */
const column = (html: string, label: string) => html.split('<section').find((s) => s.includes(`aria-label="${label}"`)) ?? ''
const entry = (campaign: string, over: Record<string, unknown> = {}) => ({ campaign, title: `Title ${campaign}`, stage: 'draft', target_list_url: SHEET, ...over })

describe('P1911 the contract', () => {
  it('reads an absent or malformed board as empty and keeps the replies', () => {
    for (const bad of [undefined, null, 'x', 7, {}, { 0: entry('a') }]) {
      const v = viewWith(bad)
      expect(v.board).toEqual([])
      expect(v.campaigns).toHaveLength(1)
    }
  })

  it('skips only the entries it cannot read, and the first of two with one id wins', () => {
    const v = viewWith([null, 7, [], {}, entry('../x'), entry('Bad Id'), entry('a'), entry('a', { title: 'Second' }), entry('b')])
    expect(v.board.map((b) => [b.campaign, b.title])).toEqual([['a', 'Title a'], ['b', 'Title b']])
  })

  it('reads each field by itself', () => {
    const v = viewWith([entry('a', { title: 7, stage: 'active', target_list_url: {} }), entry('b', { title: '  ', stage: null, target_list_url: null })])
    expect(v.board).toEqual([
      { campaign: 'a', title: 'a', stage: null, target_list_url: null },
      { campaign: 'b', title: 'b', stage: null, target_list_url: null },
    ])
  })

  it('survives the round trip through the server, which parses once and sends it on', () => {
    const once = viewWith([entry('a', { stage: 'paused' }), entry('b', { stage: 'nope' })])
    expect(parseView(JSON.parse(JSON.stringify({ ok: true, ...once })))).toEqual(once)
  })
})

describe('P1911 the board', () => {
  it('shows all five columns in order with their counts, each campaign in its own', () => {
    const html = page(viewWith([...STAGES.map((stage) => entry(`c-${stage}`, { stage })), entry('extra', { stage: 'done' })], (raw) => (raw.campaigns = [])))
    expect([...html.matchAll(/<section[^>]*aria-label="([^"]+)"/g)].map((m) => m[1])).toEqual(['Draft', 'Ready', 'Running', 'Paused', 'Done'])
    for (const [stage, label] of [['draft', 'Draft'], ['ready', 'Ready'], ['running', 'Running'], ['paused', 'Paused'], ['done', 'Done']]) {
      expect(column(html, label)).toContain(`Title c-${stage}`)
      expect(html.split(`Title c-${stage}`)).toHaveLength(2)
    }
    expect(column(html, 'Done')).toContain('<span>2</span>')
    expect(column(page(viewWith([entry('a')])), 'Paused')).toContain('<span>0</span>')
  })

  it('opens the target list in a new tab, and only a safe link', () => {
    const card = (target_list_url: unknown) => page(viewWith([entry('a', { target_list_url })], (raw) => (raw.campaigns = [])))
    expect(card(SHEET)).toContain(`<a class="rp-ccard" href="${SHEET}" target="_blank" rel="noopener noreferrer">`)
    expect(card('https://claude.ai/artifact/Ab12')).toContain('href="https://claude.ai/artifact/Ab12"')
    for (const bad of ['https://evil.example/x', 'javascript:alert(1)', 'https://claude.ai/chat/x', null]) {
      const html = card(bad)
      expect(html).not.toContain('<a ')
      expect(html).not.toContain('<button')
      expect(html).toContain('No target list link')
      expect(html).toContain('Title a')
    }
  })

  it('a campaign with replies opens its detail view, also without a target list', () => {
    const v = viewWith([entry('test-campaign', { title: 'On the board', stage: 'running', target_list_url: null })])
    const html = column(page(v), 'Running')
    expect(html).toContain('<button type="button" class="rp-ccard">')
    expect(html).toContain('On the board')
    expect(html).toContain('Written to 40 · Replied 4')
    expect(html).not.toContain('No target list link')
    expect(page(v, 'test-campaign')).toContain('Results by message')
    // an id without replies has no detail view
    expect(page(viewWith([entry('a')]), 'a')).not.toContain('Results by message')
  })

  it('an unknown status is visible in Draft and says so', () => {
    const html = column(page(viewWith([entry('a', { stage: 'someday' })])), 'Draft')
    expect(html).toContain('Title a')
    expect(html).toContain('Status not recognised')
    expect(column(page(viewWith([entry('a')])), 'Draft')).not.toContain('Status not recognised')
  })

  it('a campaign the board leaves out still has its card, in its own column', () => {
    for (const board of [undefined, [], [entry('other')]]) {
      const cards = boardCards(viewWith(board))
      expect(cards.filter((c) => c.id === 'test-campaign')).toHaveLength(1)
      expect(column(page(viewWith(board)), 'Running')).toContain('Test campaign')
    }
  })

  it('people invited by hand stay off, also when the board names them', () => {
    const v = viewWith([entry('test-campaign', { title: 'By hand title' })], (raw) => (raw.campaigns[0].direct = true))
    expect(page(v)).toContain('No campaigns yet')
    expect(page(v)).not.toContain('By hand title')
  })

  it('never reaches the Inbox', () => {
    const v = viewWith([entry('a'), entry('b')])
    expect(shownCampaigns(v, 'all').map((c) => c.campaign)).toEqual(['test-campaign'])
    expect(shownLeads(v, 'all')).toEqual(shownLeads(viewWith(undefined), 'all'))
  })
})
