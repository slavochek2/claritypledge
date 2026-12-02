// P1759 round 5: a refresh refused by the concurrency gate is not throttled; collector size check is incremental.
import { describe, it, beforeAll, afterAll, beforeEach, afterEach, expect, vi } from 'vitest'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import { app } from '../api'
import { setRemoteExecForTests, clearRemoteCachesForTests } from '../remoteWorktrees'

let server: ReturnType<typeof createServer>
let baseUrl: string
const origHosts = process.env.KANBAN_REMOTE_HOSTS
const LIST = `{"host":"devbox","worktrees":[{"slot":"w1","branch":"feature/x","features":[{"id":"p1_a","title":"A","status":"week"}]}]}`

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

describe('#3 a refresh refused by the gate does not start the 5s throttle', () => {
  it('after the gate frees, the next refresh reaches the host', async () => {
    let listCalls = 0
    let release: () => void = () => {}
    const hold = new Promise<void>((r) => (release = r))
    setRemoteExecForTests(async (_c, cmd) => {
      if (cmd === 'list') {
        listCalls++
        return LIST
      }
      await hold
      return JSON.stringify({ frontmatter: {}, content: 'x' })
    })
    const t0 = Date.now()
    await fetch(`${baseUrl}/api/remote-worktrees`) // prime: attempt recorded at t0
    expect(listCalls).toBe(1)
    const held = [
      fetch(`${baseUrl}/api/remote-features/p31/content?worktree=devbox:w1`),
      fetch(`${baseUrl}/api/remote-features/p32/content?worktree=devbox:w1`),
    ]
    await new Promise((r) => setTimeout(r, 150))
    vi.spyOn(Date, 'now').mockReturnValue(t0 + 10_000) // cache still valid, throttle window over
    const refused = await (await fetch(`${baseUrl}/api/remote-worktrees?refresh=true`)).json()
    expect(listCalls).toBe(1) // never reached the host
    expect(refused.hosts[0].status).not.toBe('offline')
    release()
    await Promise.all(held)
    await fetch(`${baseUrl}/api/remote-worktrees?refresh=true`)
    expect(listCalls).toBe(2) // not throttled by the refused attempt
  })
})

describe('#4 collector size check is incremental', () => {
  it('the truncation loop never re-serializes the whole result', () => {
    const src = readFileSync(resolve(process.cwd(), '..', '..', 'scripts', 'devbox', 'kanban-collector.sh'), 'utf-8')
    const loop = src.slice(src.indexOf('while total > MAX_LIST'), src.indexOf('# The estimate is only an estimate'))
    expect(loop).toBeTruthy()
    expect(loop).not.toMatch(/encoded_size\(|json\.dumps\(/)
    expect(join('a', 'b')).toBeTruthy()
  })
})
