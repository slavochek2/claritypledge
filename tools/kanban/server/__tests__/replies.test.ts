import { describe, it, beforeAll, afterAll, beforeEach, afterEach, expect, vi } from 'vitest'
import { app } from '../api'
import { repliesTiming } from '../replies'
import { KANBAN_CONFIG } from '../../config'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import type { AddressInfo } from 'net'
import type { Server } from 'http'
import { chatLink, parseView, profileLink, safeLink } from '../../src/lib/replies'
import { fakeView } from './fixtures/p1873/fake-view.mjs'

/**
 * P1873 — the Inbox / Campaigns routes. The private command is replaced by
 * fixtures/p1873/fake-campaigns-cmd.mjs, which records argv and stdin. Invented people only.
 */

const CMD = new URL('./fixtures/p1873/fake-campaigns-cmd.mjs', import.meta.url).pathname
const ORIGIN = `http://localhost:${KANBAN_CONFIG.ports.frontend}`
const JSON_HEADERS = { 'Content-Type': 'application/json', Origin: ORIGIN }

let server: Server
let API = ''
let dir = ''
let logs: string[] = []
const spies: { mockRestore(): void }[] = []
const realTimeout = repliesTiming.timeoutMs

const post = (path: string, body: unknown, headers: Record<string, string> = JSON_HEADERS) =>
  fetch(`${API}${path}`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) })
const runs = async () => {
  try {
    return (await readFile(join(dir, 'runs.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  } catch {
    return []
  }
}

/** Wait until the fake command has recorded a run of this verb (it logs before doing anything slow). */
async function startedRun(verb: string) {
  for (let i = 0; i < 200; i++) {
    if ((await runs()).some((r) => r.verb === verb)) return
    await new Promise((res) => setTimeout(res, 25))
  }
  throw new Error(`no ${verb} run started`)
}

beforeAll(async () => {
  server = app.listen(0)
  API = `http://localhost:${(server.address() as AddressInfo).port}`
})
afterAll(() => server.close())

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'p1873-'))
  process.env.KANBAN_CAMPAIGNS_CMD = CMD
  process.env.FAKE_CMD_LOG = join(dir, 'runs.jsonl')
  process.env.FAKE_CMD_MODE = 'ok'
  logs = []
  for (const m of ['log', 'warn', 'error', 'info'] as const) {
    spies.push(vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')) }))
  }
})
afterEach(async () => {
  spies.splice(0).forEach((s) => s.mockRestore())
  repliesTiming.timeoutMs = realTimeout
  for (const k of ['KANBAN_CAMPAIGNS_CMD', 'FAKE_CMD_LOG', 'FAKE_CMD_MODE', 'FAKE_CMD_SEND', 'FAKE_CMD_PIDFILE', 'FAKE_CMD_LEADS', 'FAKE_CMD_LONG', 'FAKE_CMD_CHANGED', 'FAKE_CMD_BEEPER']) Reflect.deleteProperty(process.env, k)
  await rm(dir, { recursive: true, force: true })
})

describe('enable switch', () => {
  it('unset: config says off and every route is 404, and nothing runs', async () => {
    delete process.env.KANBAN_CAMPAIGNS_CMD
    expect((await (await fetch(`${API}/api/config`)).json()).repliesEnabled).toBe(false)
    expect((await fetch(`${API}/api/replies`)).status).toBe(404)
    expect((await post('/api/replies/check', {})).status).toBe(404)
    expect((await post('/api/replies/test-campaign/1000/status', { status: 'closed' })).status).toBe(404)
    // 404 wins over the origin check, so the feature's existence is not confirmed to a foreign page
    expect((await post('/api/replies/check', {}, { 'Content-Type': 'application/json', Origin: 'http://evil.example' })).status).toBe(404)
    expect(await runs()).toEqual([])
  })

  it('a relative path or a non-executable file counts as unset', async () => {
    process.env.KANBAN_CAMPAIGNS_CMD = 'fake-campaigns-cmd.mjs'
    expect((await fetch(`${API}/api/replies`)).status).toBe(404)
    const plain = join(dir, 'plain.sh')
    await writeFile(plain, '#!/bin/sh\necho {}\n')
    process.env.KANBAN_CAMPAIGNS_CMD = plain
    expect((await fetch(`${API}/api/replies`)).status).toBe(404)
  })

  it('set: config says on', async () => {
    expect((await (await fetch(`${API}/api/config`)).json()).repliesEnabled).toBe(true)
  })
})

describe('view', () => {
  it('returns the parsed view', async () => {
    const r = await fetch(`${API}/api/replies`)
    expect(r.status).toBe(200)
    const v = await r.json()
    expect(v.version).toBe(1)
    expect(v.capabilities.send).toBe(false)
    expect(v.campaigns[0].leads).toHaveLength(4)
    expect((await runs())[0]).toEqual({ verb: 'view', args: [], stdin: '' })
  })

  it('the page can read what the route returns (view and check)', async () => {
    expect(parseView(await (await fetch(`${API}/api/replies`)).json())).not.toBeNull()
    expect(parseView(await (await post('/api/replies/check', {})).json())).not.toBeNull()
  })

  it('P1911: both routes pass the campaigns board on, without what they cannot read', async () => {
    const good = { campaign: 'a', title: 'A campaign', stage: 'paused', target_list_url: null, copy_doc_url: null }
    process.env.FAKE_CMD_BOARD = JSON.stringify([good, 'nope', { campaign: '--help' }])
    try {
      expect((await (await fetch(`${API}/api/replies`)).json()).board).toEqual([good])
      expect((await (await post('/api/replies/check', {})).json()).board).toEqual([good])
    } finally {
      delete process.env.FAKE_CMD_BOARD
    }
  })

  it('a response of the wrong shape is "Could not read replies", never an empty inbox', async () => {
    process.env.FAKE_CMD_MODE = 'shape'
    const r = await fetch(`${API}/api/replies`)
    expect(r.status).toBe(502)
    expect(await r.json()).toEqual({ error: 'Could not read replies', code: 'shape' })
  })
})

describe('request guards (every POST)', () => {
  it('a foreign Origin gets 403 and the command does not run', async () => {
    const r = await post('/api/replies/test-campaign/1000/status', { status: 'closed' }, { 'Content-Type': 'application/json', Origin: 'http://evil.example' })
    expect(r.status).toBe(403)
    expect((await post('/api/replies/check', {}, { 'Content-Type': 'application/json' })).status).toBe(403)
    expect(await runs()).toEqual([])
  })

  it('a non-JSON POST gets 415 and the command does not run', async () => {
    const r = await post('/api/replies/test-campaign/1000/send', 'text=hi', { 'Content-Type': 'text/plain', Origin: ORIGIN })
    expect(r.status).toBe(415)
    expect(await runs()).toEqual([])
  })

  it('campaign "--help" or lead "1;x" gets 400 and the command does not run', async () => {
    expect((await post('/api/replies/--help/1000/status', { status: 'closed' })).status).toBe(400)
    expect((await post(`/api/replies/test-campaign/${encodeURIComponent('1;x')}/status`, { status: 'closed' })).status).toBe(400)
    expect((await post('/api/replies/test-campaign/1000/status', { status: '--evil' })).status).toBe(400)
    expect((await post('/api/replies/test-campaign/1000/type', { type: 'great' })).status).toBe(400)
    expect(await runs()).toEqual([])
  })

  it('a 5,001-character draft gets 413 and nothing is cut or run', async () => {
    expect((await post('/api/replies/test-campaign/1000/draft', { text: 'x'.repeat(5001) })).status).toBe(413)
    expect(await runs()).toEqual([])
    expect((await post('/api/replies/test-campaign/1000/draft', { text: 'x'.repeat(5000) })).status).toBe(200)
  })
})

describe('arguments and stdin', () => {
  it('status and type go as argv in a fixed order', async () => {
    expect((await post('/api/replies/test-campaign/1000/status', { status: 'meeting' })).status).toBe(200)
    expect((await post('/api/replies/test-campaign/1000/type', { type: 'notnow' })).status).toBe(200)
    const r = await runs()
    expect(r[0]).toEqual({ verb: 'set-status', args: ['test-campaign', '1000', 'meeting'], stdin: '' })
    expect(r[1]).toEqual({ verb: 'set-type', args: ['test-campaign', '1000', 'notnow'], stdin: '' })
  })

  it('a draft with shell characters and newlines reaches stdin byte for byte, never argv', async () => {
    const text = 'Hi $(rm -rf ~) `id` "q" \'s\' ; | & > <\nline two\n\ttab — ünïcode'
    expect((await post('/api/replies/test-campaign/1000/draft', { text })).status).toBe(200)
    expect((await runs())[0]).toEqual({ verb: 'draft', args: ['test-campaign', '1000'], stdin: text })
  })

  it('ask returns the entries; their text is data for the page, not markup', async () => {
    const r = await post('/api/replies/test-campaign/1000/ask', { text: 'Make it shorter' })
    expect(r.status).toBe(200)
    const body = await r.json()
    expect(body.entries[1]).toMatchObject({ who: 'ai', draft: 'Hi Ada, <b>yes</b>' })
    expect((await runs())[0]).toMatchObject({ verb: 'ask', stdin: 'Make it shorter' })
  })
})

describe('P1883 routes', () => {
  const lead = '/api/replies/test-campaign/1000'

  it('move passes status and place as arguments, in a fixed order', async () => {
    expect((await post(`${lead}/move`, { from: 'answer', status: 'meeting', order: -1796000000000.25 })).status).toBe(200)
    expect((await runs())[0]).toEqual({ verb: 'move', args: ['test-campaign', '1000', 'meeting', '-1796000000000.25', '--from', 'answer'], stdin: '' })
  })

  it('a bad status, place, outcome or version gets 400 and the command does not run', async () => {
    for (const body of [{ status: 'archived', order: 1 }, {}, { order: '1' }, { order: null }, { order: 1, from: undefined }, { order: 1, from: '--help' }].map((b) => ({ from: 'answer', status: 'meeting', ...b }))) {
      expect((await post(`${lead}/move`, body)).status).toBe(400)
    }
    for (const outcome of ['maybe', undefined, ['sent'], '--help']) expect((await post(`${lead}/resolve-send`, { outcome })).status).toBe(400)
    for (const version of ['--version', '', 7, {}, 'a b', 'x'.repeat(65)]) expect((await post(`${lead}/send`, { text: 'Hi', version })).status).toBe(400)
    expect(await runs()).toEqual([])
  })

  it('send passes the version on screen, and goes without one when there is none', async () => {
    await post(`${lead}/send`, { text: 'Hi', version: '2026-12-01T09:00:00.000Z' })
    await post(`${lead}/send`, { text: 'Hi', version: null })
    expect((await runs()).map((r) => r.args)).toEqual([['test-campaign', '1000', '--version', '2026-12-01T09:00:00.000Z'], ['test-campaign', '1000']])
  })

  it('resolve-send reports how many answers were settled, and 0 for anything else', async () => {
    expect(await (await post(`${lead}/resolve-send`, { outcome: 'not-sent' })).json()).toEqual({ ok: true, changed: 1 })
    process.env.FAKE_CMD_CHANGED = 'x'
    expect(await (await post(`${lead}/resolve-send`, { outcome: 'sent' })).json()).toEqual({ ok: true, changed: 0 })
    expect((await runs()).map((r) => r.args[2])).toEqual(['not-sent', 'sent'])
    process.env.FAKE_CMD_MODE = 'fail'
    expect((await post(`${lead}/resolve-send`, { outcome: 'sent' })).status).toBe(502)
  })

  it('first-send-checked runs with no arguments, only for this page', async () => {
    expect((await post('/api/replies/first-send-checked', {}, { 'Content-Type': 'application/json', Origin: 'http://evil.example' })).status).toBe(403)
    expect(await runs()).toEqual([])
    expect((await post('/api/replies/first-send-checked', {})).status).toBe(200)
    expect(await runs()).toEqual([{ verb: 'first-send-checked', args: [], stdin: '' }])
  })
})

describe('P1911 a campaign moves', () => {
  it('passes the campaign and the stage, and nothing else', async () => {
    const r = await post('/api/replies/change-lead/stage', { stage: 'paused', extra: '--help' })
    expect(r.status).toBe(200)
    expect(await runs()).toEqual([{ verb: 'set-stage', args: ['change-lead', 'paused'], stdin: '' }])
  })

  it('a bad campaign, a bad stage or a foreign page changes nothing', async () => {
    for (const [path, body] of [['--help', { stage: 'paused' }], ['a;b', { stage: 'paused' }], ['a', { stage: 'active' }], ['a', { stage: '--help' }], ['a', { stage: ['paused'] }], ['a', {}]] as const) {
      expect((await post(`/api/replies/${encodeURIComponent(path)}/stage`, body)).status).toBe(400)
    }
    expect((await post('/api/replies/a/stage', { stage: 'paused' }, { ...JSON_HEADERS, Origin: 'https://evil.example' })).status).toBe(403)
    expect(await runs()).toEqual([])
  })

  it('a refusal by the command is an error, not a silent success', async () => {
    process.env.FAKE_CMD_MODE = 'fail'
    const r = await post('/api/replies/a/stage', { stage: 'paused' })
    expect(r.ok).toBe(false)
    expect(await r.text()).not.toContain('SECRET')
  })
})

describe('failures never leak content', () => {
  it('a failing command returns the fixed error; none of its output reaches the response or the log', async () => {
    process.env.FAKE_CMD_MODE = 'fail'
    const r = await post('/api/replies/test-campaign/1000/draft', { text: 'Ada Example private draft' })
    expect(r.status).toBe(502)
    const body = await r.text()
    expect(JSON.parse(body)).toEqual({ error: 'The replies command failed', code: 'failed' })
    const all = body + logs.join('\n')
    for (const s of ['SECRET', 'Ada', 'private draft', 'unknown lead']) expect(all).not.toContain(s)
    expect(logs.join('\n')).toMatch(/replies draft exit=1 \d+ms/)
  })

  it('a command that hangs, and a child it started, are both killed at the timeout', { timeout: 20000 }, async () => {
    process.env.FAKE_CMD_MODE = 'hang'
    process.env.FAKE_CMD_PIDFILE = join(dir, 'grandchild.pid')
    // generous: under a loaded parallel run the fake command can take seconds just to start
    repliesTiming.timeoutMs = () => 6000
    const r = await fetch(`${API}/api/replies`)
    expect(r.status).toBe(504)
    expect(await r.json()).toEqual({ error: 'The replies command took too long', code: 'timeout' })
    const pid = Number(await readFile(join(dir, 'grandchild.pid'), 'utf8'))
    expect(pid).toBeGreaterThan(0)
    await new Promise((res) => setTimeout(res, 200))
    expect(() => process.kill(pid, 0)).toThrow() // gone
  })
})

describe('single flight and sending', () => {
  it('a second Check now while one runs gets 409, and the command records one fetch', async () => {
    process.env.FAKE_CMD_MODE = 'slow'
    const first = post('/api/replies/check', {})
    await startedRun('fetch')
    const second = await post('/api/replies/check', {})
    expect(second.status).toBe(409)
    expect((await second.json()).code).toBe('busy')
    expect((await first).status).toBe(200)
    expect((await runs()).filter((r) => r.verb === 'fetch')).toHaveLength(1)
  })

  it('beeper-check passes on a known state only, with no arguments, and only for this page (P1992)', async () => {
    for (const state of ['ok', 'not-open', 'connecting', 'failed']) {
      process.env.FAKE_CMD_BEEPER = state
      expect(await (await post('/api/replies/beeper-check', {})).json()).toEqual({ state })
    }
    process.env.FAKE_CMD_BEEPER = 'Ada Example wrote something'
    const odd = await post('/api/replies/beeper-check', {})
    expect(odd.status).toBe(502)
    expect(await odd.text()).not.toContain('Ada')
    expect(new Set((await runs()).map((r) => JSON.stringify(r)))).toEqual(new Set([JSON.stringify({ verb: 'beeper-check', args: [], stdin: '' })]))
    expect((await post('/api/replies/beeper-check', {}, { 'Content-Type': 'application/json', Origin: 'http://evil.example' })).status).toBe(403)
  })

  it('beeper-check never runs twice at once nor beside a Check now or a send (P1992)', { timeout: 20000 }, async () => {
    process.env.FAKE_CMD_MODE = 'slow'
    const first = post('/api/replies/beeper-check', {})
    await startedRun('beeper-check')
    expect((await post('/api/replies/beeper-check', {})).status).toBe(409)
    // the founder's own check is not refused: it waits for the look to end
    const check = post('/api/replies/check', {})
    await new Promise((res) => setTimeout(res, 300))
    expect((await runs()).map((r) => r.verb)).toEqual(['beeper-check'])
    expect((await first).status).toBe(200)
    await startedRun('fetch')
    expect((await post('/api/replies/beeper-check', {})).status).toBe(409)
    expect((await check).status).toBe(200)
    expect((await runs()).map((r) => r.verb)).toEqual(['beeper-check', 'fetch'])
    const sent = post('/api/replies/test-campaign/1000/send', { text: 'Hi' })
    await startedRun('send')
    expect((await post('/api/replies/beeper-check', {})).status).toBe(409)
    expect(await (await sent).json()).toEqual({ state: 'sent' })
    // and a send pressed while the page looks for Beeper goes out after the look, once
    const look = post('/api/replies/beeper-check', {})
    await vi.waitFor(async () => expect((await runs()).filter((r) => r.verb === 'beeper-check')).toHaveLength(2))
    const pressed = post('/api/replies/test-campaign/1000/send', { text: 'Hi' })
    await new Promise((res) => setTimeout(res, 300))
    expect((await runs()).filter((r) => r.verb === 'send')).toHaveLength(1)
    expect((await look).status).toBe(200)
    expect(await (await pressed).json()).toEqual({ state: 'sent' })
    expect((await runs()).filter((r) => r.verb === 'send')).toHaveLength(2)
  })

  it('a send that times out is "not-confirmed" and is never retried', { timeout: 20000 }, async () => {
    process.env.FAKE_CMD_MODE = 'hang'
    repliesTiming.timeoutMs = () => 6000
    const r = await post('/api/replies/test-campaign/1000/send', { text: 'Hello Ada' })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ state: 'not-confirmed' })
    expect((await runs()).filter((x) => x.verb === 'send')).toHaveLength(1)
  })

  it('a send that succeeds is "sent"; a second send for the same person while one runs is refused', async () => {
    process.env.FAKE_CMD_MODE = 'slow'
    const first = post('/api/replies/test-campaign/1000/send', { text: 'Hello Ada' })
    await startedRun('send')
    const second = await post('/api/replies/test-campaign/1000/send', { text: 'Hello Ada' })
    expect(second.status).toBe(409)
    expect(await (await first).json()).toEqual({ state: 'sent' })
    expect((await runs()).filter((x) => x.verb === 'send')).toHaveLength(1)
  })
})

describe('contract helpers', () => {
  it('parseView accepts the invented view and rejects wrong versions and shapes', () => {
    expect(parseView(fakeView())?.campaigns[0].meta.people_total).toBe(120)
    expect(parseView({ ...fakeView(), version: 2 })).toBeNull()
    const bad = fakeView()
    ;(bad.campaigns[0].leads[0] as { status: string }).status = 'archived'
    expect(parseView(bad)).toBeNull()
  })

  it('safeLink allows only https LinkedIn profile/chat, Google Docs and Claude artifact links', () => {
    expect(safeLink('https://www.linkedin.com/in/ada-example/')).toBe('https://www.linkedin.com/in/ada-example/')
    expect(safeLink('https://linkedin.com/messaging/thread/123/')).not.toBeNull()
    expect(safeLink('https://docs.google.com/spreadsheets/d/x/edit')).not.toBeNull()
    expect(safeLink('https://claude.ai/artifact/Ab12_x-9')).toBe('https://claude.ai/artifact/Ab12_x-9') // P1911
    // a person's links stay LinkedIn only
    expect(profileLink('https://claude.ai/artifact/Ab12_x-9')).toBeNull()
    expect(chatLink('https://claude.ai/artifact/Ab12_x-9')).toBeNull()
    for (const bad of [
      'https://claude.ai/artifact/',
      'https://claude.ai/chat/x',
      'https://claude.ai/artifact/../chat/x',
      'https://claude.ai/artifact/x/y',
      'https://www.claude.ai/artifact/x',
      'https://claude.ai.evil.example/artifact/x',
      'http://claude.ai/artifact/x',
      'https://www.linkedin.com.evil.example/in/x',
      'javascript:alert(1)',
      'http://www.linkedin.com/in/x',
      'https://www.linkedin.com/feed/',
      // a link carrying a username (built here so no address-shaped text sits in the file)
      `https://${['user', 'www.linkedin.com'].join('@')}/in/x`,
      'https://evil.example/https://www.linkedin.com/in/x',
      'not a url',
    ]) expect(safeLink(bad)).toBeNull()
  })
})
