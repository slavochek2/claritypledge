// P1759 #2/#6: a private (embargoed/archived) spec is served only while it is a regular file inside a checkout,
// including after it has been cached.
import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync, rmSync, unlinkSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { execFileSync } from 'child_process'

let root: string
let outside: string
let server: ReturnType<typeof createServer>
let base: string
const prevRoot = process.env.KANBAN_PROJECT_ROOT
const spec = (t: string) => `---\nstatus: week\ntype: task\nrank: 1\ncreated_date: '2026-12-02'\n---\n\n# ${t}\n`

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-priv-root-')))
  outside = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-priv-out-')))
  execFileSync('git', ['init', '-q', root])
  mkdirSync(join(root, 'features'))
  mkdirSync(join(root, '.private', 'features'), { recursive: true })
  writeFileSync(join(root, '.private', 'features', 'p9400_priv.md'), spec('P9400 private'))
  process.env.KANBAN_PROJECT_ROOT = root
  const { app } = await import('../api')
  server = app.listen(0)
  base = `http://localhost:${(server.address() as AddressInfo).port}`
})
afterAll(() => {
  server.close()
  if (prevRoot === undefined) delete process.env.KANBAN_PROJECT_ROOT
  else process.env.KANBAN_PROJECT_ROOT = prevRoot
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

describe('private spec content', () => {
  it('serves a real private spec, then refuses it once it is swapped for a symlink out (cache must not bypass)', async () => {
    const list = await (await fetch(`${base}/api/features?refresh=true`)).json()
    const card = list.find((f: { id: string }) => f.id === 'p9400_priv')
    expect(card?.private).toBe(true)
    const first = await fetch(`${base}/api/features/p9400_priv/content`)
    expect(first.status).toBe(200)

    const p = join(root, '.private', 'features', 'p9400_priv.md')
    writeFileSync(join(outside, 'swapped.md'), spec('SWAPPED PRIVATE SECRET'))
    unlinkSync(p)
    symlinkSync(join(outside, 'swapped.md'), p)
    const second = await fetch(`${base}/api/features/p9400_priv/content`)
    expect(second.status).toBeGreaterThanOrEqual(400)
    expect(JSON.stringify(await second.json())).not.toContain('SWAPPED PRIVATE SECRET')
  })
})
