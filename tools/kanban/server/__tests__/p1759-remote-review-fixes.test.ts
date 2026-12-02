// P1759 review fixes for the remote side: ssh option injection (#1), host-wide SSH bound (#5),
// text sanitization (#7).
import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync, rmSync, realpathSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { app } from '../api'
import {
  setRemoteExecForTests,
  clearRemoteCachesForTests,
  parseRemoteHostsConfig,
  remoteCacheSizesForTests,
} from '../remoteWorktrees'

let server: ReturnType<typeof createServer>
let baseUrl: string
let binDir: string
const origPath = process.env.PATH
const origHosts = process.env.KANBAN_REMOTE_HOSTS
const HOST = 'devbox=u@100.64.0.1|~/.ssh/k'

beforeAll(() => {
  process.env.KANBAN_OPEN_DRY_RUN = 'true'
  binDir = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-bin-')))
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
  process.env.KANBAN_REMOTE_HOSTS = HOST
  process.env.PATH = origPath
})

describe('#1 ssh option injection', () => {
  it('rejects targets that start with a dash', () => {
    for (const bad of ['-oProxyCommand=touch /tmp/x', '-F/etc/passwd', '-J evil', '--help']) {
      process.env.KANBAN_REMOTE_HOSTS = `devbox=${bad}|~/.ssh/k`
      expect(parseRemoteHostsConfig()).toEqual([])
    }
    process.env.KANBAN_REMOTE_HOSTS = HOST
    expect(parseRemoteHostsConfig()).toHaveLength(1)
  })

  it("passes '--' immediately before the target and the command after it", async () => {
    const argsFile = join(binDir, 'argv.txt')
    writeFileSync(join(binDir, 'ssh'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${argsFile}"\necho '{"host":"devbox","worktrees":[]}'\n`)
    chmodSync(join(binDir, 'ssh'), 0o755)
    process.env.PATH = `${binDir}:${origPath}`
    const res = await fetch(`${baseUrl}/api/remote-worktrees?refresh=true`)
    expect((await res.json()).hosts[0].status).toBe('online')
    const argv = readFileSync(argsFile, 'utf-8').trim().split('\n')
    const i = argv.indexOf('u@100.64.0.1')
    expect(i).toBeGreaterThan(0)
    expect(argv[i - 1]).toBe('--')
    expect(argv[i + 1]).toBe('list')
  })
})

describe('#5 host-wide SSH bound', () => {
  it('never runs more than 2 ssh calls at once for a host, across distinct spec ids', async () => {
    let active = 0
    let peak = 0
    let calls = 0
    setRemoteExecForTests(async (_c, cmd) => {
      if (cmd === 'list') {
        return JSON.stringify({ host: 'devbox', worktrees: [{ slot: 'w1', branch: 'feature/x', features: [] }] })
      }
      calls++
      active++
      peak = Math.max(peak, active)
      await new Promise((r) => setTimeout(r, 40))
      active--
      return JSON.stringify({ frontmatter: {}, content: 'x' })
    })
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, n) => fetch(`${baseUrl}/api/remote-features/p${100 + n}/content?worktree=devbox:w1`))
    )
    // Over the cap the answer is a quick 503 (busy), never a 5xx crash and never more parallel ssh.
    for (const r of results) expect([200, 503]).toContain(r.status)
    expect(peak).toBeLessThanOrEqual(2)
    expect(calls).toBeLessThanOrEqual(20)
  })

  it('refresh=true cannot be used to hammer the host: repeated refreshes reach ssh at most once per interval', async () => {
    let calls = 0
    setRemoteExecForTests(async () => {
      calls++
      return JSON.stringify({ host: 'devbox', worktrees: [] })
    })
    for (let n = 0; n < 8; n++) await fetch(`${baseUrl}/api/remote-worktrees?refresh=true`)
    expect(calls).toBeLessThanOrEqual(1)
  })

  it('caches a failed spec fetch for the TTL (one ssh call for repeated failures)', async () => {
    let calls = 0
    setRemoteExecForTests(async (_c, cmd) => {
      if (cmd === 'list') return JSON.stringify({ host: 'devbox', worktrees: [] })
      calls++
      throw new Error('connection reset')
    })
    for (let n = 0; n < 4; n++) {
      const r = await fetch(`${baseUrl}/api/remote-features/p777/content?worktree=devbox:w1`)
      expect(r.status).toBe(503)
    }
    expect(calls).toBe(1)
  })

  it('bounds the spec cache size (distinct ids cannot grow it without limit)', async () => {
    setRemoteExecForTests(async (_c, cmd) => {
      if (cmd === 'list') return JSON.stringify({ host: 'devbox', worktrees: [] })
      return JSON.stringify({ frontmatter: {}, content: 'x' })
    })
    for (let n = 0; n < 150; n++) {
      await fetch(`${baseUrl}/api/remote-features/p${1000 + n}/content?worktree=devbox:w1`)
    }
    expect(remoteCacheSizesForTests().spec).toBeLessThanOrEqual(100)
  })
})

describe('#7 sanitization is not bypassable', () => {
  it('removes every < and > even from unclosed or nested tags, in titles, tags and frontmatter', async () => {
    setRemoteExecForTests(async (_c, cmd) => {
      if (cmd === 'list') {
        return JSON.stringify({
          host: 'devbox',
          worktrees: [
            {
              slot: 'w1',
              branch: 'feature/x',
              features: [
                {
                  id: 'p1',
                  title: '<img src=x onerror=alert(1) <scr<script>ipt>alert(2)',
                  status: 'week',
                  tags: ['<b', 'a>b', '<<svg onload=1>>'],
                  workstream: '<iframe src=//evil',
                },
              ],
            },
          ],
        })
      }
      return JSON.stringify({
        frontmatter: { note: '<img src=x onerror=1 <b>nested</b', other: 'ok' },
        content: 'plain body',
      })
    })
    const rf = await (await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w1`)).json()
    const dump = JSON.stringify([rf[0].title, rf[0].tags, rf[0].workstream])
    expect(dump).not.toMatch(/[<>]/)
    const spec = await (await fetch(`${baseUrl}/api/remote-features/p1/content?worktree=devbox:w1`)).json()
    expect(JSON.stringify(spec.frontmatter)).not.toMatch(/[<>]/)
    expect(existsSync(binDir)).toBe(true)
  })
})
