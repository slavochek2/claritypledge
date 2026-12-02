// P1759 round 3, server side: stem ids round-trip, truncation flag passthrough, busy is not offline.
import { describe, it, beforeAll, afterAll, beforeEach, afterEach, expect, vi } from 'vitest'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import { app } from '../api'
import { setRemoteExecForTests, clearRemoteCachesForTests } from '../remoteWorktrees'

let server: ReturnType<typeof createServer>
let baseUrl: string
const origHosts = process.env.KANBAN_REMOTE_HOSTS
const feat = (id: string) => `{"id":"${id}","title":"T","status":"week","type":"task","rank":1}`
const listOf = (features: string, extra = '') =>
  `{"host":"devbox","worktrees":[{"slot":"w1","branch":"feature/x"${extra},"features":[${features}]}]}`

beforeAll(() => {
  server = app.listen(0)
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`
})
afterAll(() => {
  server.close()
  if (origHosts === undefined) delete process.env.KANBAN_REMOTE_HOSTS
  else process.env.KANBAN_REMOTE_HOSTS = origHosts
  setRemoteExecForTests(null)
  clearRemoteCachesForTests()
})
beforeEach(() => {
  setRemoteExecForTests(null)
  clearRemoteCachesForTests()
  process.env.KANBAN_REMOTE_HOSTS = 'devbox=u@100.64.0.1|~/.ssh/k'
})
afterEach(() => vi.restoreAllMocks())

describe('MEDIUM: list id round-trips into spec content', () => {
  it('a stem id from list is accepted by the content route and reaches the collector unchanged', async () => {
    const seen: string[] = []
    setRemoteExecForTests(async (_c, cmd) => {
      seen.push(cmd)
      if (cmd === 'list') return listOf(feat('p10_alpha_feature'))
      return JSON.stringify({ frontmatter: {}, content: '# body' })
    })
    const feats = await (await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w1`)).json()
    const id = feats[0].id
    expect(id).toBe('p10_alpha_feature')
    const r = await fetch(`${baseUrl}/api/remote-features/${id}/content?worktree=devbox:w1`)
    expect(r.status).toBe(200)
    expect(seen).toContain('spec w1 p10_alpha_feature')
  })
})

describe('MEDIUM: truncation flag', () => {
  it('passes the per-worktree truncated flag through to the client', async () => {
    setRemoteExecForTests(async () => listOf(feat('p1_a'), ',"truncated":true'))
    const r = await (await fetch(`${baseUrl}/api/remote-worktrees`)).json()
    expect(r.hosts[0].status).toBe('online')
    expect(r.hosts[0].worktrees[0].truncated).toBe(true)
  })
})

describe('MEDIUM: busy in list is not offline', () => {
  let release: () => void = () => {}
  let hold: Promise<void> = Promise.resolve()

  function install() {
    setRemoteExecForTests(async (_c, cmd) => {
      if (cmd === 'list') return listOf(feat('p1_a'))
      await hold
      return JSON.stringify({ frontmatter: {}, content: 'x' })
    })
  }
  async function fillGate() {
    hold = new Promise<void>((r) => (release = r))
    const held = [
      fetch(`${baseUrl}/api/remote-features/p31/content?worktree=devbox:w1`),
      fetch(`${baseUrl}/api/remote-features/p32/content?worktree=devbox:w1`),
    ]
    await new Promise((r) => setTimeout(r, 150))
    return held
  }

  it('no cached list: reports busy, not offline, and the features route answers 503 busy', async () => {
    install()
    const held = await fillGate()
    const wt = await (await fetch(`${baseUrl}/api/remote-worktrees`)).json()
    expect(wt.hosts[0].status).toBe('busy')
    const f = await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w1`)
    expect(f.status).toBe(503)
    const b = await f.json()
    expect(b.busy).toBe(true)
    expect(b.offline).toBeUndefined()
    release()
    await Promise.all(held)
  })

  it('with an expired cached list: serves the last good list while busy', async () => {
    install()
    const first = await (await fetch(`${baseUrl}/api/remote-worktrees`)).json()
    expect(first.hosts[0].worktrees.length).toBe(1)
    const held = await fillGate()
    const realNow = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(realNow + 60_000)
    const again = await (await fetch(`${baseUrl}/api/remote-worktrees`)).json()
    vi.restoreAllMocks()
    expect(again.hosts[0].status).toBe('online')
    expect(again.hosts[0].worktrees.length).toBe(1)
    release()
    await Promise.all(held)
  })
})
