// P1759 Done-When item 4: hostile remote payloads (title, tags, frontmatter, branch) leave no < or > and no control chars.
import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import { app } from '../api'
import { setRemoteExecForTests, clearRemoteCachesForTests } from '../remoteWorktrees'

let server: ReturnType<typeof createServer>
let baseUrl: string
const origHosts = process.env.KANBAN_REMOTE_HOSTS

const HOSTILE = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)',
  '<<b><i>nested</b>',
  'tab\there\nnewline\r\nx',
  '$(touch /tmp/pwned) and `id`',
  'a<b>c$(rm -rf /)\u0007bell\u001b[31m',
]

// Collects every string value AND every object key.
function walkStrings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v)
  else if (Array.isArray(v)) v.forEach((x) => walkStrings(x, out))
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      out.push(k)
      walkStrings(x, out)
    }
  }
  return out
}
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/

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

describe('hostile remote payloads come back clean', () => {
  for (const [i, bad] of HOSTILE.entries()) {
    it(`payload ${i}: title, tags, workstream, branch and spec frontmatter/body`, async () => {
      setRemoteExecForTests(async (_c, cmd) => {
        if (cmd === 'list') {
          return JSON.stringify({
            host: 'devbox',
            worktrees: [
              { slot: 'w1', branch: bad, features: [{ id: 'p1_a', title: bad, status: 'week', tags: [bad, bad], workstream: bad }] },
              { slot: 'w2', branch: `feature/${bad}`, features: [] },
            ],
          })
        }
        return JSON.stringify({ frontmatter: { title: bad, tags: [bad], nested: { x: bad, [bad]: 'v' } }, content: `# ${bad}\n${bad}` })
      })
      const r1 = await fetch(`${baseUrl}/api/remote-worktrees`)
      const r2 = await fetch(`${baseUrl}/api/remote-features?worktree=devbox:w1`)
      const r3 = await fetch(`${baseUrl}/api/remote-features/p1_a/content?worktree=devbox:w1`)
      // an error body would pass the cleanliness checks vacuously, so require real 200 answers first
      expect([r1.status, r2.status, r3.status]).toEqual([200, 200, 200])
      const wts = await r1.json()
      const feats = await r2.json()
      const spec = await r3.json()
      // and require that the hostile fields actually came back (sanitized, not dropped)
      expect(feats).toHaveLength(1)
      expect(feats[0].id).toBe('p1_a')
      expect(feats[0].title.trim().length).toBeGreaterThan(0)
      expect(feats[0].tags.length).toBeGreaterThan(0)
      expect(feats[0].tags.every((t: string) => t.trim().length > 0)).toBe(true)
      const w1 = wts.hosts[0].worktrees.find((w: { slot: string }) => w.slot === 'w1')
      expect(w1.branch.length).toBeGreaterThan(0)
      expect(spec.frontmatter.nested).toBeTruthy()
      expect(spec.frontmatter.nested.x).toBeTruthy()
      expect(spec.content.trim().length).toBeGreaterThan(0)
      const strings = [...walkStrings(wts), ...walkStrings(feats), ...walkStrings(spec.frontmatter)]
      expect(strings.length).toBeGreaterThan(0)
      for (const s of strings) {
        expect(s, JSON.stringify(s)).not.toMatch(/[<>]/)
        expect(s, JSON.stringify(s)).not.toMatch(CONTROL)
      }
      // the body keeps its newlines and tabs but never an angle bracket or other control char
      expect(spec.content).not.toMatch(/[<>]/)
      expect(spec.content).not.toMatch(CONTROL)
      // no shell substitution survives anywhere
      expect(JSON.stringify([wts, feats, spec])).not.toContain('$(')
    })
  }
})
