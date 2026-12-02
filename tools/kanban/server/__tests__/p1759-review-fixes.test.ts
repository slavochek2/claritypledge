// P1759 review fixes: symlinked scan roots, cache-before-containment, move destination,
// and symlink coverage across all 9 local read/write routes. Own throwaway project root.
import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import {
  mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync, rmSync, readFileSync,
  readdirSync, unlinkSync,
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { execFileSync } from 'child_process'

let root: string
let outside: string
let wtBase: string
let server: ReturnType<typeof createServer>
let base: string
const prevRoot = process.env.KANBAN_PROJECT_ROOT

const spec = (title: string, extra = '') =>
  `---\nstatus: week\ntype: task\nrank: 1\ncreated_date: '2026-12-02'\n${extra}---\n\n# ${title}\n\nbody\n`
const j = (method: string, body: unknown) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-root-')))
  outside = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-outside-')))
  wtBase = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-wt-')))
  execFileSync('git', ['init', '-q', root])
  mkdirSync(join(root, 'features'))
  writeFileSync(join(root, 'features', 'p9001_good.md'), spec('P9001 good'))
  writeFileSync(join(root, 'features', 'p9004_move.md'), spec('P9004 move'))
  writeFileSync(join(root, 'features', 'p9005_cache.md'), spec('P9005 cache'))

  // (a) symlinked private archive scan root
  mkdirSync(join(root, '.private'))
  mkdirSync(join(outside, 'private-archive'))
  writeFileSync(join(outside, 'private-archive', 'p9200_priv.md'), spec('P9200 outside private'))
  symlinkSync(join(outside, 'private-archive'), join(root, '.private', 'features'))

  // (b) a worktree whose features/ is a symlink to outside
  mkdirSync(join(wtBase, 'wt1'))
  mkdirSync(join(outside, 'wt-features'))
  writeFileSync(join(outside, 'wt-features', 'p9300_wt.md'), spec('P9300 via symlinked features dir'))
  symlinkSync(join(outside, 'wt-features'), join(wtBase, 'wt1', 'features'))

  // (c) move destination: features/done is a symlink to outside
  mkdirSync(join(outside, 'done-target'))
  symlinkSync(join(outside, 'done-target'), join(root, 'features', 'done'))

  // (d) symlinked opportunity + article files
  mkdirSync(join(root, '.private', 'crm', 'opportunities'), { recursive: true })
  mkdirSync(join(root, 'content', 'articles'), { recursive: true })
  writeFileSync(join(outside, 'o1_evil.md'), '---\nname: Evil\nstage: contacted\n---\nsecret')
  writeFileSync(join(outside, 'a7_evil.md'), '---\nstatus: draft\n---\n# secret article')
  symlinkSync(join(outside, 'o1_evil.md'), join(root, '.private', 'crm', 'opportunities', 'o1_evil.md'))
  symlinkSync(join(outside, 'a7_evil.md'), join(root, 'content', 'articles', 'a7_evil.md'))
  writeFileSync(join(root, '.private', 'crm', 'opportunities', 'o2_good.md'), '---\nname: Good\nstage: contacted\n---\nok')
  writeFileSync(join(root, 'content', 'articles', 'a8_good.md'), '---\nstatus: draft\n---\n# good article')

  process.env.KANBAN_PROJECT_ROOT = root
  process.env.KANBAN_OPEN_DRY_RUN = 'true'
  const { app, allowWorktreeBasesForTests } = await import('../api')
  allowWorktreeBasesForTests([wtBase])
  server = app.listen(0)
  base = `http://localhost:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
  delete process.env.KANBAN_OPEN_DRY_RUN
  if (prevRoot === undefined) delete process.env.KANBAN_PROJECT_ROOT
  else process.env.KANBAN_PROJECT_ROOT = prevRoot
  for (const d of [root, outside, wtBase]) rmSync(d, { recursive: true, force: true })
})

describe('#2 symlinked scan roots are not followed', () => {
  it('main board omits specs reached through a symlinked .private/features', async () => {
    const res = await fetch(`${base}/api/features?refresh=true`)
    expect(res.status).toBe(200)
    const ids = (await res.json()).map((f: { id: string }) => f.id)
    expect(ids).toContain('p9001_good')
    expect(ids).not.toContain('p9200_priv')
  })

  it('a worktree whose features/ is a symlink out lists nothing', async () => {
    const res = await fetch(`${base}/api/features?refresh=true&worktree=${encodeURIComponent(join(wtBase, 'wt1'))}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([])
  })
})

describe('#3 move destination containment', () => {
  it('refuses status=done when features/done is a symlink out; nothing written anywhere', async () => {
    const before = readFileSync(join(root, 'features', 'p9004_move.md'), 'utf-8')
    const res = await fetch(`${base}/api/features/p9004_move`, j('PATCH', { status: 'done' }))
    expect(res.status).toBe(403)
    expect(readdirSync(join(outside, 'done-target'))).toEqual([])
    expect(readFileSync(join(root, 'features', 'p9004_move.md'), 'utf-8')).toBe(before)
  })
})

describe('#6 containment is checked before the content cache is served', () => {
  it('after a cached read, swapping the file for a symlink out stops it being served', async () => {
    const p = join(root, 'features', 'p9005_cache.md')
    const first = await fetch(`${base}/api/features/p9005_cache/content`)
    expect(first.status).toBe(200)
    writeFileSync(join(outside, 'p9005_swapped.md'), spec('SWAPPED SECRET'))
    unlinkSync(p)
    symlinkSync(join(outside, 'p9005_swapped.md'), p)
    const second = await fetch(`${base}/api/features/p9005_cache/content`)
    expect(second.status).toBeGreaterThanOrEqual(400)
    expect(JSON.stringify(await second.json())).not.toContain('SWAPPED SECRET')
  })

  it('same for an article', async () => {
    const p = join(root, 'content', 'articles', 'a8_good.md')
    const first = await fetch(`${base}/api/articles/a8_good/content`)
    expect(first.status).toBe(200)
    writeFileSync(join(outside, 'a8_swapped.md'), '---\nstatus: draft\n---\n# SWAPPED SECRET')
    unlinkSync(p)
    symlinkSync(join(outside, 'a8_swapped.md'), p)
    const second = await fetch(`${base}/api/articles/a8_good/content`)
    expect(second.status).toBeGreaterThanOrEqual(400)
    expect(JSON.stringify(await second.json())).not.toContain('SWAPPED SECRET')
  })
})

describe('#13 symlinks across all 9 local routes (3 resources x list, content, PATCH)', () => {
  const refused = (s: number) => expect(s).toBeGreaterThanOrEqual(400)
  const secret = (b: unknown) => expect(JSON.stringify(b)).not.toContain('secret')

  it('opportunities: list omits, content refused, PATCH refused and target untouched', async () => {
    const list = await fetch(`${base}/api/opportunities?refresh=true`)
    expect(list.status).toBe(200)
    const ids = (await list.json()).map((o: { id: string }) => o.id)
    expect(ids).toContain('o2_good')
    expect(ids).not.toContain('o1_evil')
    const c = await fetch(`${base}/api/opportunities/o1_evil/content`)
    refused(c.status)
    secret(await c.json())
    const before = readFileSync(join(outside, 'o1_evil.md'), 'utf-8')
    const p = await fetch(`${base}/api/opportunities/o1_evil`, j('PATCH', { stage: 'active' }))
    refused(p.status)
    expect(readFileSync(join(outside, 'o1_evil.md'), 'utf-8')).toBe(before)
  })

  it('articles: list omits and content refused for a symlinked article', async () => {
    const list = await fetch(`${base}/api/articles?refresh=true`)
    expect(list.status).toBe(200)
    expect((await list.json()).some((a: { id: string }) => a.id.startsWith('a7'))).toBe(false)
    const c = await fetch(`${base}/api/articles/a7_evil/content`)
    refused(c.status)
    secret(await c.json())
  })

  // features: list, content and PATCH for a symlinked spec are covered in p1759-containment.test.ts
})
