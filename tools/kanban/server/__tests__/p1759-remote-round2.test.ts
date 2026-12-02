// P1759 round 2, server side: body and nested-frontmatter sanitization, NaN tolerance,
// distinct busy / missing / offline answers, ssh key path validation.
import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import { app } from '../api'
import { setRemoteExecForTests, clearRemoteCachesForTests, parseRemoteHostsConfig } from '../remoteWorktrees'

let server: ReturnType<typeof createServer>
let baseUrl: string
const origHosts = process.env.KANBAN_REMOTE_HOSTS
const HOST = 'devbox=u@100.64.0.1|~/.ssh/k'
const listOf = (features: string) =>
  `{"host":"devbox","worktrees":[{"slot":"w1","branch":"feature/x","features":${features}}]}`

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
  process.env.KANBAN_REMOTE_HOSTS = HOST
})

describe('sanitization of body and nested frontmatter', () => {
  it('removes angle brackets, backticks and control characters from the body but keeps its lines', async () => {
    setRemoteExecForTests(async (_c, cmd) => {
      if (cmd === 'list') return listOf('[]')
      return JSON.stringify({
        frontmatter: {},
        content: '# T\n<script>alert(1)</script>\nline `two` \u0007bell\n<img src=x onerror=1',
      })
    })
    const r = await (await fetch(`${baseUrl}/api/remote-features/p1/content?worktree=devbox:w1`)).json()
    expect(r.content).not.toMatch(/[<>`]/)
    expect(r.content).not.toContain('\u0007')
    expect(r.content.split('\n').length).toBeGreaterThanOrEqual(4)
    expect(r.content).toContain('# T')
  })

  it('sanitizes strings inside nested arrays and objects, and drops non-plain values', async () => {
    setRemoteExecForTests(async (_c, cmd) => {
      if (cmd === 'list') return listOf('[]')
      return JSON.stringify({
        frontmatter: { tags: ['<b>x', ['<i>y']], nested: { a: '<svg onload=1>', deep: { b: '`c`' } }, ok: 3 },
        content: 'x',
      })
    })
    const r = await (await fetch(`${baseUrl}/api/remote-features/p2/content?worktree=devbox:w1`)).json()
    expect(JSON.stringify(r.frontmatter)).not.toMatch(/[<>`]/)
    expect(r.frontmatter.ok).toBe(3)
  })
})

describe('non-finite numbers do not take the host offline', () => {
  it('NaN, Infinity and -Infinity ranks give a per-feature fallback of 999 and the host stays online', async () => {
    setRemoteExecForTests(async () =>
      listOf('[{"id":"p1","title":"a","rank":NaN},{"id":"p2","title":"b","rank":-Infinity},{"id":"p3","title":"c","rank":Infinity},{"id":"p4","title":"NaN here","rank":4}]')
    )
    const wt = await (await fetch(`${baseUrl}/api/remote-worktrees`)).json()
    expect(wt.hosts[0].status).toBe('online')
    const feats = await (await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w1`)).json()
    expect(feats.map((f: { rank: number }) => f.rank)).toEqual([999, 999, 999, 4])
    expect(feats[3].title).toBe('NaN here')
  })
})

describe('busy, missing and offline are different answers', () => {
  it('missing spec (remote exit 4) is 404 with missing:true', async () => {
    setRemoteExecForTests(async (_c, cmd) => {
      if (cmd === 'list') return listOf('[]')
      throw Object.assign(new Error('Command failed: not found: spec'), { code: 4 })
    })
    const r = await fetch(`${baseUrl}/api/remote-features/p9/content?worktree=devbox:w1`)
    expect(r.status).toBe(404)
    expect((await r.json()).missing).toBe(true)
  })

  it('unreachable host is 503 with offline:true', async () => {
    setRemoteExecForTests(async (_c, cmd) => {
      if (cmd === 'list') return listOf('[]')
      throw Object.assign(new Error('ssh: connect to host: Operation timed out'), { code: 255 })
    })
    const r = await fetch(`${baseUrl}/api/remote-features/p8/content?worktree=devbox:w1`)
    expect(r.status).toBe(503)
    const b = await r.json()
    expect(b.offline).toBe(true)
    expect(b.busy).toBeUndefined()
  })

  it('over the concurrency cap is 503 with busy:true and not offline', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    setRemoteExecForTests(async (_c, cmd) => {
      if (cmd === 'list') return listOf('[]')
      await gate
      return JSON.stringify({ frontmatter: {}, content: 'x' })
    })
    const held = [fetch(`${baseUrl}/api/remote-features/p31/content?worktree=devbox:w1`), fetch(`${baseUrl}/api/remote-features/p32/content?worktree=devbox:w1`)]
    await new Promise((r) => setTimeout(r, 150))
    const third = await fetch(`${baseUrl}/api/remote-features/p33/content?worktree=devbox:w1`)
    expect(third.status).toBe(503)
    const b = await third.json()
    expect(b.busy).toBe(true)
    expect(b.offline).toBeUndefined()
    release()
    await Promise.all(held)
  })
})

describe('ssh key path validation', () => {
  it('rejects a key path that starts with a dash', () => {
    process.env.KANBAN_REMOTE_HOSTS = 'devbox=u@100.64.0.1|-oProxyCommand=x'
    expect(parseRemoteHostsConfig()).toEqual([])
    process.env.KANBAN_REMOTE_HOSTS = 'devbox=u@100.64.0.1|~/.ssh/k'
    expect(parseRemoteHostsConfig()).toHaveLength(1)
  })
})
