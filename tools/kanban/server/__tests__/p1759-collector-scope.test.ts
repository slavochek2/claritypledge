// P1759 Done-When item 8: registry entries must be direct wN children of the trusted dir; scan scope is
// top level plus first-level done/ and archive/, never a dated sprint folder.
import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { spawnSync } from 'child_process'
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

// Resolved from this file, not the cwd. P1759_COLLECTOR points the suite at a mutated copy to prove the tests can fail.
const SCRIPT = process.env.P1759_COLLECTOR ?? resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'scripts', 'devbox', 'kanban-collector.sh')
let base: string
let repo: string
let trusted: string

function run(cmd: string) {
  return spawnSync('bash', [SCRIPT], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, DEVBOX_REPO_DIR: repo, DEVBOX_WORKTREES_DIR: trusted, DEVBOX_HOST_ID: 'devbox', SSH_ORIGINAL_COMMAND: cmd } as NodeJS.ProcessEnv,
    encoding: 'utf-8',
    timeout: 8000,
  })
}
const md = (title: string) => `---\nstatus: week\nrank: 1\n---\n\n# ${title}\n`
function register(name: string, wtPath: string) {
  const d = join(repo, '.git', 'worktrees', name)
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, 'gitdir'), `${wtPath}/.git\n`)
  writeFileSync(join(d, 'HEAD'), 'ref: refs/heads/b\n')
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-coll-scope-')))
  repo = join(base, 'repo')
  trusted = join(base, 'trusted')
  mkdirSync(join(repo, '.git'), { recursive: true })
  writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')

  const w1 = join(trusted, 'w1')
  const f = join(w1, 'features')
  for (const d of [f, join(f, 'done'), join(f, 'archive'), join(f, 'done', '2026-11-sprint'), join(f, '2026-11-sprint')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(f, 'p10_top.md'), md('top'))
  writeFileSync(join(f, 'done', 'p11_done.md'), md('done'))
  writeFileSync(join(f, 'archive', 'p12_archive.md'), md('archive'))
  writeFileSync(join(f, '2026-11-sprint', 'p13_sprint_top.md'), md('sprint under features'))
  writeFileSync(join(f, 'done', '2026-11-sprint', 'p14_sprint_done.md'), md('sprint under done'))
  register('w1', w1)

  // registry points at a nested path under a real slot, and at a non-wN child
  mkdirSync(join(w1, 'x', 'features'), { recursive: true })
  writeFileSync(join(w1, 'x', 'features', 'p20_nested.md'), md('NESTED'))
  register('nested', join(w1, 'x'))
  mkdirSync(join(trusted, 'foo', 'features'), { recursive: true })
  writeFileSync(join(trusted, 'foo', 'features', 'p21_foo.md'), md('FOO'))
  register('foo', join(trusted, 'foo'))

  // gitdir spoofing: the registry entry is named w2 and its gitdir points OUTSIDE the trusted dir, at a
  // directory that is itself called w2
  const outside = join(base, 'outside', 'w2')
  mkdirSync(join(outside, 'features'), { recursive: true })
  writeFileSync(join(outside, 'features', 'p30_spoof.md'), md('SPOOF'))
  register('w2', outside)
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('collector slot and scan scope', () => {
  it('a registry entry at a nested path (trusted/w1/x) or a non-wN child (trusted/foo) is not listed', () => {
    const r = run('list')
    expect(r.status, r.stderr).toBe(0)
    const out = JSON.parse(r.stdout)
    expect(out.worktrees.map((w: { slot: string }) => w.slot).sort()).toEqual(['main', 'w1'])
    expect(r.stdout).not.toMatch(/NESTED|FOO|SPOOF|p20_nested|p21_foo|p30_spoof/)
    expect(run('spec x p20').status).toBe(2) // not even a valid slot token
    expect(run('spec foo p21').status).toBe(2)
  })

  it('gitdir spoofing: an entry whose gitdir points outside the trusted dir is not listed or served', () => {
    const out = JSON.parse(run('list').stdout)
    expect(out.worktrees.map((w: { slot: string }) => w.slot)).not.toContain('w2')
    expect(run('spec w2 p30').status).toBe(4)
  })

  // The symlinked-wN escape is covered in p1759-collector-round3.test.ts:
  // 'a wN entry that is a symlink is not a slot, even if the registry points at it'.

  it('lists top level, done/ and archive/, but not a dated sprint folder', () => {
    const w = JSON.parse(run('list').stdout).worktrees.find((x: { slot: string }) => x.slot === 'w1')
    const ids = w.features.map((x: { id: string }) => x.id).sort()
    expect(ids).toEqual(['p10_top', 'p11_done', 'p12_archive'])
    expect(ids).not.toContain('p13_sprint_top')
    expect(ids).not.toContain('p14_sprint_done')
    // and spec cannot reach into a sprint folder either
    expect(run('spec w1 p13').status).toBe(4)
    expect(run('spec w1 p14').status).toBe(4)
  })
})
