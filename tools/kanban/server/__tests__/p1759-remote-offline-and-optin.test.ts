// P1759: feature is a no-op unless KANBAN_REMOTE_HOSTS is set; /api/open allowlist is unaffected;
// the real ssh path gives up within 10s (fake `ssh` on PATH, so the production execFile timeout is exercised).
import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import { mkdtempSync, writeFileSync, chmodSync, existsSync, rmSync, realpathSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { app } from '../api'
import { setRemoteExecForTests, clearRemoteCachesForTests } from '../remoteWorktrees'

let server: ReturnType<typeof createServer>
let baseUrl: string
let binDir: string
let marker: string
const origPath = process.env.PATH
const origHosts = process.env.KANBAN_REMOTE_HOSTS

beforeAll(() => {
  process.env.KANBAN_OPEN_DRY_RUN = 'true'
  binDir = realpathSync(mkdtempSync(join(tmpdir(), 'p1757-bin-')))
  marker = join(binDir, 'ssh-was-called')
  // Fake ssh: records that it ran, then hangs like a stopped VM that never answers.
  writeFileSync(join(binDir, 'ssh'), `#!/bin/sh\ntouch "${marker}"\nexec sleep 60\n`)
  chmodSync(join(binDir, 'ssh'), 0o755)
  server = app.listen(0)
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
  process.env.PATH = origPath
  if (origHosts === undefined) delete process.env.KANBAN_REMOTE_HOSTS
  else process.env.KANBAN_REMOTE_HOSTS = origHosts
  delete process.env.KANBAN_OPEN_DRY_RUN
  setRemoteExecForTests(null)
  clearRemoteCachesForTests()
  rmSync(binDir, { recursive: true, force: true })
})

beforeEach(() => {
  setRemoteExecForTests(null)
  clearRemoteCachesForTests()
  delete process.env.KANBAN_REMOTE_HOSTS
  process.env.PATH = `${binDir}:${origPath}`
  rmSync(marker, { force: true })
})

describe('P1759 opt-in', () => {
  it('is a no-op without KANBAN_REMOTE_HOSTS: empty hosts, ssh never spawned', async () => {
    const res = await fetch(`${baseUrl}/api/remote-worktrees`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ hosts: [] })
    expect(existsSync(marker)).toBe(false)
  })

  it('ignores a malformed KANBAN_REMOTE_HOSTS (no valid host): still no ssh', async () => {
    process.env.KANBAN_REMOTE_HOSTS = 'devbox=bad target;rm -rf /|key, =x, nohost'
    const res = await fetch(`${baseUrl}/api/remote-worktrees`)
    expect(await res.json()).toEqual({ hosts: [] })
    expect(existsSync(marker)).toBe(false)
  })

  it('GET /api/worktrees never spawns ssh, with or without hosts configured', async () => {
    process.env.KANBAN_REMOTE_HOSTS = 'devbox=u@100.64.0.1|~/.ssh/k'
    const res = await fetch(`${baseUrl}/api/worktrees`)
    expect(res.status).toBe(200)
    expect(existsSync(marker)).toBe(false)
  })

  it('/api/open answers identically with and without KANBAN_REMOTE_HOSTS (allowedBases unchanged)', async () => {
    const probe = async () => {
      const out: Array<[number, unknown]> = []
      for (const path of ['features/done/INDEX.md', 'devbox:w1', '/etc/passwd', 'remote://devbox/w1/features/p1.md']) {
        const r = await fetch(`${baseUrl}/api/open`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: path.startsWith('features/') ? join(process.cwd(), '..', '..', path) : path }),
        })
        out.push([r.status, await r.json()])
      }
      return JSON.stringify(out)
    }
    const without = await probe()
    process.env.KANBAN_REMOTE_HOSTS = 'devbox=u@100.64.0.1|~/.ssh/k'
    const withHosts = await probe()
    expect(withHosts).toBe(without)
    expect(JSON.parse(without)[0][0]).toBe(200) // the legitimate path is allowed in both cases
    expect(JSON.parse(without)[1][0]).toBe(403)
  })
})

describe('P1759 offline resilience through the real ssh path', () => {
  it('reports offline within 10s when ssh hangs, and local /api/worktrees stays fast meanwhile', async () => {
    process.env.KANBAN_REMOTE_HOSTS = 'devbox=u@100.64.0.1|~/.ssh/k'
    const t0 = Date.now()
    const remote = fetch(`${baseUrl}/api/remote-worktrees`)

    await new Promise((r) => setTimeout(r, 300)) // let the remote probe start
    const l0 = performance.now()
    const local = await fetch(`${baseUrl}/api/worktrees`)
    const localMs = performance.now() - l0
    expect(local.status).toBe(200)
    expect(localMs).toBeLessThan(1000)

    const res = await remote
    const elapsed = Date.now() - t0
    expect(existsSync(marker)).toBe(true) // the production execFile path really ran
    const body = await res.json()
    expect(body.hosts[0].status).toBe('offline')
    expect(elapsed).toBeLessThan(11_500)
    expect(elapsed).toBeGreaterThanOrEqual(9_000) // killed by the 10s cap, not by an early error
  }, 20_000)
})
