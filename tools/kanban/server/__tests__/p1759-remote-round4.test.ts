// P1759 round 4, server side: completed_at passthrough, removed slot is 404 missing.
import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import { app } from '../api'
import { setRemoteExecForTests, clearRemoteCachesForTests } from '../remoteWorktrees'

let server: ReturnType<typeof createServer>
let baseUrl: string
const origHosts = process.env.KANBAN_REMOTE_HOSTS
const listOf = (features: string) => `{"host":"devbox","worktrees":[{"slot":"w1","branch":"feature/x","features":[${features}]}]}`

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

describe('round 4 server', () => {
  it('#3 passes a valid completed_at through and drops a malformed one', async () => {
    setRemoteExecForTests(async () =>
      listOf(`{"id":"p1_a","title":"A","status":"done","completed_at":"2026-11-30"},{"id":"p2_b","title":"B","status":"done","completed_at":"<x>"}`))
    const feats = await (await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w1`)).json()
    expect(feats.find((f: { id: string }) => f.id === 'p1_a').completed_at).toBe('2026-11-30')
    expect(feats.find((f: { id: string }) => f.id === 'p2_b').completed_at).toBeUndefined()
  })

  it('#5 a slot removed on an online host is 404 missing, not 200 []', async () => {
    setRemoteExecForTests(async () => listOf(`{"id":"p1_a","title":"A","status":"week"}`))
    const r = await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w9`)
    expect(r.status).toBe(404)
    expect((await r.json()).missing).toBe(true)
    expect((await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w1`)).status).toBe(200)
  })
})
