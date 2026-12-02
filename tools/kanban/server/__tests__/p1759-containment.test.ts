// P1759: realpath containment of local feature/article/opportunity roots.
// Runs against a throwaway git repo (KANBAN_PROJECT_ROOT is read at api.ts import time).
import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync, rmSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { execFileSync } from 'child_process'

let root: string
let outside: string
let server: ReturnType<typeof createServer>
let baseUrl: string
const prevRoot = process.env.KANBAN_PROJECT_ROOT

const spec = (id: string, title: string) =>
  `---\nstatus: week\ntype: task\nrank: 1\ncreated_date: '2026-12-02'\n---\n\n# ${id.toUpperCase()}: ${title}\n\nbody\n`

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'p1757-root-')))
  outside = realpathSync(mkdtempSync(join(tmpdir(), 'p1757-outside-')))
  execFileSync('git', ['init', '-q', root])
  mkdirSync(join(root, 'features'))
  mkdirSync(join(root, 'content', 'articles'), { recursive: true })
  writeFileSync(join(root, 'features', 'p9001_good.md'), spec('p9001', 'good'))
  // Outside targets that must never be served or written through the board
  writeFileSync(join(outside, 'p9002_evil.md'), spec('p9002', 'evil'))
  writeFileSync(join(outside, 'a9_evil.md'), '---\nstatus: draft\n---\nsecret')
  symlinkSync(join(outside, 'p9002_evil.md'), join(root, 'features', 'p9002_evil.md'))
  symlinkSync(join(outside, 'a9_evil.md'), join(root, 'content', 'articles', 'a9_evil.md'))
  // A whole subdirectory that is a symlink to the outside
  symlinkSync(outside, join(root, 'features', 'linked-dir'))

  process.env.KANBAN_PROJECT_ROOT = root
  process.env.KANBAN_OPEN_DRY_RUN = 'true'
  const { app } = await import('../api')
  server = app.listen(0)
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
  delete process.env.KANBAN_OPEN_DRY_RUN
  if (prevRoot === undefined) delete process.env.KANBAN_PROJECT_ROOT
  else process.env.KANBAN_PROJECT_ROOT = prevRoot
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

describe('P1759 realpath containment (local routes, no ?worktree=)', () => {
  it('lists the real feature and omits symlinked specs and symlinked directories', async () => {
    const res = await fetch(`${baseUrl}/api/features?refresh=true`)
    expect(res.status).toBe(200)
    const ids = (await res.json()).map((f: { id: string }) => f.id)
    expect(ids).toContain('p9001_good')
    expect(ids).not.toContain('p9002_evil')
  })

  it('refuses to serve content for a symlinked spec', async () => {
    const ok = await fetch(`${baseUrl}/api/features/p9001_good/content`)
    expect(ok.status).toBe(200)
    const bad = await fetch(`${baseUrl}/api/features/p9002_evil/content`)
    expect(bad.status).toBe(404)
  })

  it('refuses to write through a symlinked spec and leaves the target untouched', async () => {
    const before = readFileSync(join(outside, 'p9002_evil.md'), 'utf-8')
    const res = await fetch(`${baseUrl}/api/features/p9002_evil`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'today' }),
    })
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.status).toBeLessThan(500)
    expect(readFileSync(join(outside, 'p9002_evil.md'), 'utf-8')).toBe(before)
  })

  it('omits a symlinked article and refuses to write through it', async () => {
    const before = readFileSync(join(outside, 'a9_evil.md'), 'utf-8')
    const list = await fetch(`${baseUrl}/api/articles?refresh=true`)
    if (list.status === 200) {
      const ids = (await list.json()).map((a: { id: string }) => a.id)
      expect(ids.some((i: string) => i.startsWith('a9'))).toBe(false)
    }
    const res = await fetch(`${baseUrl}/api/articles/a9_evil`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'published' }),
    })
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.status).toBeLessThan(500)
    expect(readFileSync(join(outside, 'a9_evil.md'), 'utf-8')).toBe(before)
  })

  it('POST /api/open refuses a path reached through a symlink out of the checkout', async () => {
    const res = await fetch(`${baseUrl}/api/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: join(root, 'features', 'linked-dir', 'p9002_evil.md') }),
    })
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.status).toBeLessThan(500)
  })
})
