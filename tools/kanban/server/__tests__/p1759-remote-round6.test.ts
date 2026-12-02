// P1759 round 6 #2 (server half): a features request carrying refresh=true reaches the host once the throttle window is over.
import { describe, it, beforeAll, afterAll, beforeEach, afterEach, expect, vi } from 'vitest'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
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

describe('round 6 #2', () => {
  it('GET /api/remote-features?refresh=true busts the cached list and reaches the host; the plain call does not', async () => {
    let listCalls = 0
    setRemoteExecForTests(async () => {
      listCalls++
      return LIST
    })
    const t0 = Date.now()
    await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w1`)
    expect(listCalls).toBe(1)
    vi.spyOn(Date, 'now').mockReturnValue(t0 + 10_000) // cache valid, throttle window over
    await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w1`)
    expect(listCalls).toBe(1) // served from cache
    const r = await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w1&refresh=true`)
    expect(r.status).toBe(200)
    expect(listCalls).toBe(2) // the refresh reached the host
  })
})
