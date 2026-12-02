// P1759 round 3 (collector): the trusted worktrees dir is a required install-time constant and is never
// followed through a symlink; ids match the local board format and round-trip into `spec`; an oversized list
// is truncated per worktree with a flag instead of being rejected; frontmatter needs a closing fence nearby.
import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { spawnSync } from 'child_process'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync, rmSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

const SCRIPT = process.env.P1759_COLLECTOR ?? resolve(process.cwd(), '..', '..', 'scripts', 'devbox', 'kanban-collector.sh')

let base: string
let repo: string
let trusted: string
let outside: string

const spec = (title: string, extra = '') => `---\nstatus: week\ntype: task\nrank: 5\n${extra}---\n\n# ${title}\n\nbody text\n`

function run(cmd: string, env: Record<string, string | undefined> = {}, timeout = 8000) {
  const merged: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    DEVBOX_REPO_DIR: repo,
    DEVBOX_WORKTREES_DIR: trusted,
    DEVBOX_HOST_ID: 'devbox',
    SSH_ORIGINAL_COMMAND: cmd,
    ...env,
  }
  const e = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined)) as NodeJS.ProcessEnv
  return spawnSync('bash', [SCRIPT], { env: e, encoding: 'utf-8', timeout })
}

function register(repoDir: string, name: string, wtPath: string, head = 'ref: refs/heads/b\n') {
  const d = join(repoDir, '.git', 'worktrees', name)
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, 'gitdir'), `${wtPath}/.git\n`)
  writeFileSync(join(d, 'HEAD'), head)
}

function slotsOf(r: { stdout: string }) {
  return JSON.parse(r.stdout).worktrees.map((w: { slot: string }) => w.slot)
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-coll-r3-')))
  repo = join(base, 'repo')
  trusted = join(base, 'trusted', 'worktrees') // NOT under the checkout
  outside = join(base, 'outside')
  for (const d of [join(repo, '.git'), join(repo, 'features'), trusted, outside]) mkdirSync(d, { recursive: true })
  writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')

  const w1 = join(trusted, 'w1')
  mkdirSync(join(w1, 'features'), { recursive: true })
  writeFileSync(join(w1, 'features', 'p10_alpha_feature.md'), spec('P10 alpha'))
  register(repo, 'w1', w1)

  // w2 is a symlink to a directory outside, but named like a slot inside the trusted dir
  mkdirSync(join(outside, 'real-w2', 'features'), { recursive: true })
  writeFileSync(join(outside, 'real-w2', 'features', 'p20_evil.md'), spec('P20 EVIL'))
  symlinkSync(join(outside, 'real-w2'), join(trusted, 'w2'))
  register(repo, 'w2', join(trusted, 'w2'))
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('HIGH 1: the trusted root is required, constant and never followed through a symlink', () => {
  it('is not defaulted under the writable checkout: unset means rejected (exit 2), nothing listed', () => {
    const r = run('list', { DEVBOX_WORKTREES_DIR: undefined })
    expect(r.status).toBe(2)
    expect(r.stdout).toBe('')
  })

  it('an unsubstituted install placeholder is also rejected', () => {
    expect(run('list', { DEVBOX_WORKTREES_DIR: '@@TRUSTED_WORKTREES_DIR@@' }).status).toBe(2)
  })

  it('a relative or dotted path is rejected', () => {
    expect(run('list', { DEVBOX_WORKTREES_DIR: 'trusted/worktrees' }).status).toBe(2)
    expect(run('list', { DEVBOX_WORKTREES_DIR: `${trusted}/../worktrees` }).status).toBe(2)
  })

  it('a trusted dir that is itself a symlink is rejected', () => {
    const link = join(base, 'trusted-link')
    symlinkSync(trusted, link)
    const r = run('list', { DEVBOX_WORKTREES_DIR: link })
    expect(r.status).toBe(2)
    expect(r.stdout).toBe('')
  })

  it('a symlink anywhere in the chain above the trusted dir is rejected', () => {
    const linkParent = join(base, 'trusted-parent-link')
    symlinkSync(join(base, 'trusted'), linkParent)
    const r = run('list', { DEVBOX_WORKTREES_DIR: join(linkParent, 'worktrees') })
    expect(r.status).toBe(2)
    expect(r.stdout).toBe('')
  })

  it('a wN entry that is a symlink is not a slot, even if the registry points at it', () => {
    const r = run('list')
    expect(r.status, r.stderr).toBe(0)
    expect(slotsOf(r)).toEqual(expect.arrayContaining(['main', 'w1']))
    expect(slotsOf(r)).not.toContain('w2')
    expect(r.stdout).not.toContain('EVIL')
    expect(run('spec w2 p20').status).toBe(4)
  })
})

describe('MEDIUM: ids match the local board format and round-trip into spec', () => {
  it('list returns the full filename stem and spec accepts exactly that id', () => {
    const list = JSON.parse(run('list').stdout)
    const w1 = list.worktrees.find((w: { slot: string }) => w.slot === 'w1')
    const id = w1.features[0].id
    expect(id).toBe('p10_alpha_feature') // what the local board uses: the file name without .md
    const s = run(`spec w1 ${id}`)
    expect(s.status, s.stderr).toBe(0)
    expect(JSON.parse(s.stdout).content).toContain('body text')
  })

  it('the bare number still resolves, and an unknown stem is not found', () => {
    expect(run('spec w1 p10').status).toBe(0)
    expect(run('spec w1 p10_nope').status).toBe(4)
  })

  it('a stem cannot smuggle a path', () => {
    for (const bad of ['p10_../x', 'p10_a/b', 'p10_a b', 'p10_;id']) expect(run(`spec w1 ${bad}`).status).toBe(2)
  })
})

describe('MEDIUM: an oversized list is truncated per worktree with a flag, never rejected whole', () => {
  it('truncates, flags, stays valid JSON and under the cap, and keeps the other worktrees', () => {
    const w1 = join(trusted, 'w1')
    for (let n = 0; n < 80; n++) {
      writeFileSync(join(w1, 'features', `p${100 + n}_filler_feature_with_a_long_name_${n}.md`), spec(`P${100 + n} ${'x'.repeat(60)}`))
    }
    const cap = 9000
    const r = run('list', { DEVBOX_MAX_LIST_BYTES: String(cap) })
    expect(r.status, r.stderr).toBe(0)
    expect(Buffer.byteLength(r.stdout.trim(), 'utf-8')).toBeLessThanOrEqual(cap)
    const out = JSON.parse(r.stdout)
    const wt1 = out.worktrees.find((w: { slot: string }) => w.slot === 'w1')
    expect(wt1.truncated).toBe(true)
    expect(wt1.features.length).toBeGreaterThan(0)
    expect(wt1.features.length).toBeLessThan(81)
    expect(out.worktrees.find((w: { slot: string }) => w.slot === 'main')).toBeTruthy()
    // an untruncated run has no flag
    const full = JSON.parse(run('list').stdout).worktrees.find((w: { slot: string }) => w.slot === 'w1')
    expect(full.truncated).toBeFalsy()
    expect(full.features.length).toBe(81)
  })
})

describe('LOW: frontmatter needs its closing fence near the top', () => {
  it('an unclosed opening fence with a stray --- far below is not parsed as frontmatter', () => {
    const w1 = join(trusted, 'w1')
    const filler = Array.from({ length: 400 }, (_, i) => `line ${i}`).join('\n')
    writeFileSync(join(w1, 'features', 'p900_fence.md'), `---\nstatus: today\n${filler}\n---\n# P900 fence\n`)
    const w = JSON.parse(run('list').stdout).worktrees.find((x: { slot: string }) => x.slot === 'w1')
    const f = w.features.find((x: { id: string }) => x.id === 'p900_fence')
    expect(f.status).toBe('backlog') // `status: today` was NOT read
    expect(readFileSync(SCRIPT, 'utf-8')).toContain('FRONTMATTER_MAX_LINES')
  })
})
