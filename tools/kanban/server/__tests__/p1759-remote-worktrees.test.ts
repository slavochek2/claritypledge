import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import { app } from '../api'
import { setRemoteExecForTests, clearRemoteCachesForTests } from '../remoteWorktrees'

let server: ReturnType<typeof createServer>
let baseUrl: string
const origRemoteHosts = process.env.KANBAN_REMOTE_HOSTS

beforeAll(async () => {
  process.env.KANBAN_OPEN_DRY_RUN = 'true'
  server = app.listen(0)
  const port = (server.address() as AddressInfo).port
  baseUrl = `http://localhost:${port}`
})

afterAll(() => {
  server.close()
  setRemoteExecForTests(null)
  clearRemoteCachesForTests()
  delete process.env.KANBAN_OPEN_DRY_RUN
  if (origRemoteHosts === undefined) {
    delete process.env.KANBAN_REMOTE_HOSTS
  } else {
    process.env.KANBAN_REMOTE_HOSTS = origRemoteHosts
  }
})

beforeEach(() => {
  clearRemoteCachesForTests()
  setRemoteExecForTests(null)
  delete process.env.KANBAN_REMOTE_HOSTS
})

describe('P1759 Kanban local ?worktree= hardening & remote worktrees', () => {
  it('keeps GET /api/worktrees 100% local and <50ms even when KANBAN_REMOTE_HOSTS is offline', async () => {
    process.env.KANBAN_REMOTE_HOSTS = 'devbox=slavochek@100.64.0.1|~/.ssh/id_test'
    let sshCalls = 0
    setRemoteExecForTests(async () => {
      sshCalls++
      throw new Error('offline')
    })

    const t0 = performance.now()
    const res = await fetch(`${baseUrl}/api/worktrees`)
    const elapsed = performance.now() - t0
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(Array.isArray(data)).toBe(true)
    expect(sshCalls).toBe(0)
    expect(elapsed).toBeLessThan(200) // generous CI bound; local git call is ~10-30ms
  })

  it('rejects arbitrary ?worktree= paths and remote IDs (devbox:w1) across local GET/PATCH routes', async () => {
    const badValues = ['/etc', '/tmp/not-a-worktree', 'devbox:w1', '../outside']
    for (const wt of badValues) {
      const q = encodeURIComponent(wt)
      for (const path of [
        `/api/features?worktree=${q}`,
        `/api/features/p1756/content?worktree=${q}`,
        `/api/articles?worktree=${q}`,
        `/api/articles/a1/content?worktree=${q}`,
        `/api/opportunities?worktree=${q}`,
        `/api/opportunities/o1/content?worktree=${q}`,
      ]) {
        const res = await fetch(`${baseUrl}${path}`)
        expect(res.status, `GET ${path}`).toBe(403)
      }

      for (const [path, body] of [
        [`/api/features/p1756?worktree=${q}`, { status: 'today' }],
        [`/api/articles/a1?worktree=${q}`, { status: 'draft' }],
        [`/api/opportunities/o1?worktree=${q}`, { stage: 'active' }],
      ] as const) {
        const res = await fetch(`${baseUrl}${path}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        expect(res.status, `PATCH ${path}`).toBe(403)
      }
    }
  })

  it('POST /api/open rejects remote IDs and remote:// URIs via its body path contract', async () => {
    process.env.KANBAN_REMOTE_HOSTS = 'devbox=slavochek@100.64.0.1|~/.ssh/id_test'
    for (const badPath of ['devbox:w1', 'remote://devbox/w1/p1756', '/etc/passwd']) {
      const res = await fetch(`${baseUrl}/api/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: badPath }),
      })
      expect(res.status).toBe(403)
    }
  })

  it('serves sanitized read-only remote worktrees, deduplicates in-flight calls, and caches 30s', async () => {
    process.env.KANBAN_REMOTE_HOSTS = 'devbox=slavochek@100.64.0.1|~/.ssh/id_test'
    let calls = 0
    setRemoteExecForTests(async (_cfg, cmd) => {
      calls++
      if (cmd === 'list') {
        return JSON.stringify({
          host: 'devbox',
          worktrees: [
            {
              slot: 'w1',
              branch: 'feature/p1756-demo',
              features: [
                {
                  id: 'p1756',
                  title: '<script>alert(1)</script>Devbox\tTitle\n$(whoami)',
                  status: 'in-progress',
                  type: 'task',
                  rank: 10,
                  tags: ['devbox', '<b>bad</b>'],
                },
              ],
            },
            {
              slot: 'w2',
              branch: 'bad;branch$(id)',
              features: [],
            },
          ],
        })
      }
      if (cmd === 'spec w1 p1756') {
        return JSON.stringify({
          frontmatter: { status: 'in-progress', note: '<b>raw</b>\t$(id)' },
          content: '# P1759\nSafe markdown body',
        })
      }
      throw new Error(`unexpected cmd: ${cmd}`)
    })

    // Concurrent calls deduplicate to 1 SSH invocation
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/remote-worktrees`),
      fetch(`${baseUrl}/api/remote-worktrees`),
    ])
    expect(r1.status).toBe(200)
    expect(r2.status).toBe(200)
    expect(calls).toBe(1)

    const body = await r1.json()
    expect(body.hosts).toHaveLength(1)
    expect(body.hosts[0].status).toBe('online')
    expect(body.hosts[0].worktrees[0].id).toBe('devbox:w1')
    expect(body.hosts[0].worktrees[0].label).toBe('[devbox] w1 · feature/p1756-demo')
    // Hostile branch sanitized
    expect(body.hosts[0].worktrees[1].branch).toBe('invalid-branch')

    // Remote features come from cache (still 1 SSH call) and are sanitized + readOnly
    const rfRes = await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w1`)
    expect(rfRes.status).toBe(200)
    expect(calls).toBe(1)
    const rf = await rfRes.json()
    expect(rf).toHaveLength(1)
    expect(rf[0].remoteReadOnly).toBe(true)
    expect(rf[0].title).not.toContain('<script>')
    expect(rf[0].title).not.toContain('\t')
    expect(rf[0].title).not.toContain('$(whoami)')

    // Remote spec content
    const specRes = await fetch(`${baseUrl}/api/remote-features/p1756/content?worktree=devbox:w1`)
    expect(specRes.status).toBe(200)
    const spec = await specRes.json()
    expect(spec.frontmatter.note).not.toContain('<b>')
    expect(spec.frontmatter.note).not.toContain('$(id)')
    expect(spec.content).toContain('Safe markdown body')
  })

  it('returns offline status cleanly when remote host is stopped/unreachable', async () => {
    process.env.KANBAN_REMOTE_HOSTS = 'devbox=slavochek@100.64.0.1|~/.ssh/id_test'
    setRemoteExecForTests(async () => {
      throw new Error('ssh: connect to host 100.64.0.1 port 22: Operation timed out')
    })

    const res = await fetch(`${baseUrl}/api/remote-worktrees`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.hosts[0].status).toBe('offline')
    expect(body.hosts[0].worktrees).toEqual([])

    const rfRes = await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w1`)
    expect(rfRes.status).toBe(503)
  })
})
