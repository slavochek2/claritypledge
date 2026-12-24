// P1911: every campaign on the Campaigns page, as a board by status. Invented campaigns only.
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseView, STAGES, type RepliesView } from '../../../lib/replies'
import { fakeView } from '../../../../server/__tests__/fixtures/p1873/fake-view.mjs'
import { CampaignsView } from '../CampaignsPage'
import { boardCards, shownCampaigns, shownLeads, withStage } from '../util'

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
  renderToStaticMarkup(<CampaignsView view={view} openId={openId} onMove={noop} onOpen={noop} onOpenInbox={noop} />)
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
    const v = viewWith([entry('a', { title: 7, stage: 'active', target_list_url: {} }), entry('b', { title: '  ', stage: null, target_list_url: null, copy_doc_url: null })])
    expect(v.board).toEqual([
      { campaign: 'a', title: 'a', stage: null, target_list_url: null, copy_doc_url: null },
      { campaign: 'b', title: 'b', stage: null, target_list_url: null, copy_doc_url: null },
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

  it('every card opens, whatever it has, and no card is a link', () => {
    const v = viewWith([entry('a'), entry('b', { target_list_url: null }), entry('c', { stage: 'someday', target_list_url: 'javascript:alert(1)' }), entry('test-campaign')])
    const html = page(v)
    expect(html.match(/<button type="button" class="rp-ccard" draggable="true"/g)).toHaveLength(4)
    expect(html).not.toContain('<a ')
    for (const id of ['a', 'b', 'c', 'test-campaign']) {
      const open = page(v, id)
      expect(open).toContain('← All campaigns')
      expect(open).toContain(`Title ${id}`)
      expect(open).toContain('<select')
      expect(open).toContain('<h3>Links</h3>')
    }
  })

  it('the page shows numbers first, then the links, and only safe ones', () => {
    const open = (over: Record<string, unknown>) => page(viewWith([entry('a', over)]), 'a')
    const html = open({ copy_doc_url: 'https://claude.ai/artifact/Ab12' })
    expect(html.indexOf('No numbers yet')).toBeGreaterThan(0)
    expect(html.indexOf('No numbers yet')).toBeLessThan(html.indexOf('<h3>Links</h3>'))
    expect(html).toContain(`<a href="${SHEET}" target="_blank" rel="noopener noreferrer"`)
    expect(html).toContain('href="https://claude.ai/artifact/Ab12"')
    expect(html).not.toContain('See replies in the inbox')
    for (const bad of ['https://evil.example/x', 'javascript:alert(1)', 'https://claude.ai/chat/x', null]) {
      expect(open({ target_list_url: bad })).not.toContain('<a ')
      expect(open({ target_list_url: bad })).toContain('No links yet')
    }
  })

  it('a campaign with replies keeps its numbers, under the name on its card', () => {
    const v = viewWith([entry('test-campaign', { title: 'On the board', stage: 'running', target_list_url: null })])
    const html = column(page(v), 'Running')
    expect(html).toContain('Written to 40 · Replied 4')
    expect(page(v).split('On the board')).toHaveLength(2)
    expect(page(v)).not.toContain('Test campaign')
    const open = page(v, 'test-campaign')
    expect(open).toContain('Results by message')
    expect(open).toContain('See replies in the inbox')
    expect(open).toContain('On the board')
    expect(open).not.toContain('Test campaign')
  })

  it('the status menu shows the status, and an unknown one as unknown', () => {
    expect(page(viewWith([entry('a', { stage: 'paused' })]), 'a')).toContain('<option value="paused" selected="">Paused</option>')
    expect(page(viewWith([entry('a', { stage: 'paused' })]), 'a')).not.toContain('Status not recognised')
    expect(page(viewWith([entry('a', { stage: 'someday' })]), 'a')).toContain('<option value="" disabled="" selected="">Status not recognised</option>')
  })

  it('a move changes one campaign, also one the board left out', () => {
    const v = viewWith([entry('a'), entry('b')])
    expect(boardCards(withStage(v, 'a', 'done')).map((c) => [c.id, c.stage])).toEqual([['a', 'done'], ['b', 'draft'], ['test-campaign', 'running']])
    expect(boardCards(withStage(v, 'test-campaign', 'paused')).map((c) => [c.id, c.title, c.stage])).toContainEqual(['test-campaign', 'Test campaign', 'paused'])
    expect(withStage(v, 'nope', 'done')).toEqual(v)
  })

  it('with no campaign at all the five empty columns still stand, and the page says so', () => {
    const html = page(viewWith([], (raw) => (raw.campaigns = [])))
    expect(html).toContain('No campaigns yet')
    expect(html.match(/<section/g)).toHaveLength(5)
    expect(html.match(/<span>0<\/span>/g)).toHaveLength(5)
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
