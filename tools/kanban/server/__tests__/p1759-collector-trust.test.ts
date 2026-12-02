// P1759 round 2 (#1, #2, medium): the collector treats the checkout as hostile. It never runs git or any
// checkout code, ignores worktree registry entries outside the trusted dir, and reads only through
// O_NOFOLLOW + fstat'ed fds (FIFOs and symlinks rejected without blocking).
import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { spawnSync } from 'child_process'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, chmodSync, existsSync, rmSync, realpathSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

const SCRIPT = process.env.P1759_COLLECTOR ?? resolve(process.cwd(), '..', '..', 'scripts', 'devbox', 'kanban-collector.sh')

let base: string
let repo: string
let trusted: string
let outside: string
let fakeBin: string
let marker: string

const spec = (title: string, extra = '') =>
  `---\nstatus: week\ntype: task\nrank: 5\n${extra}---\n\n# ${title}\n\nbody text\n`

function run(cmd: string, timeout = 8000) {
  const env: NodeJS.ProcessEnv = {
    PATH: `${fakeBin}:${process.env.PATH}`,
    HOME: process.env.HOME,
    DEVBOX_REPO_DIR: repo,
    DEVBOX_WORKTREES_DIR: trusted,
    DEVBOX_HOST_ID: 'devbox',
    SSH_ORIGINAL_COMMAND: cmd,
  }
  return spawnSync('bash', [SCRIPT], { env, encoding: 'utf-8', timeout })
}

function registry(name: string, wtPath: string, head: string) {
  const d = join(repo, '.git', 'worktrees', name)
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, 'gitdir'), `${wtPath}/.git\n`)
  writeFileSync(join(d, 'HEAD'), head)
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-coll-trust-')))
  repo = join(base, 'repo')
  trusted = join(repo, '.claude', 'worktrees')
  outside = join(base, 'outside')
  fakeBin = join(base, 'bin')
  marker = join(base, 'code-ran')
  for (const d of [join(repo, '.git'), join(repo, 'features'), trusted, outside, fakeBin]) mkdirSync(d, { recursive: true })

  // Anything that would run checkout or PATH code touches the marker.
  writeFileSync(join(fakeBin, 'git'), `#!/bin/sh\ntouch "${marker}"\nexit 1\n`)
  chmodSync(join(fakeBin, 'git'), 0o755)
  writeFileSync(join(base, 'fsmonitor.sh'), `#!/bin/sh\ntouch "${marker}"\n`)
  chmodSync(join(base, 'fsmonitor.sh'), 0o755)
  writeFileSync(join(repo, '.git', 'config'), `[core]\n\tfsmonitor = ${join(base, 'fsmonitor.sh')}\n`)
  mkdirSync(join(repo, '.git', 'hooks'))
  writeFileSync(join(repo, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\ntouch "${marker}"\n`)

  writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  writeFileSync(join(repo, 'features', 'p1_main.md'), spec('P1 main'))

  // trusted slot w1
  const w1 = join(trusted, 'w1')
  mkdirSync(join(w1, 'features', 'done'), { recursive: true })
  writeFileSync(join(w1, 'features', 'p10_w1.md'), spec('P10 in w1'))
  writeFileSync(join(w1, 'features', 'done', 'p11_done.md'), spec('P11 in done'))
  writeFileSync(join(w1, 'features', 'p12_nan.md'), spec('P12 nan').replace('rank: 5', 'rank: nan'))
  writeFileSync(join(w1, 'features', 'p13_inf.md'), spec('P13 inf').replace('rank: 5', 'rank: .inf'))
  writeFileSync(join(outside, 'p14_target.md'), spec('P14 SECRET OUTSIDE'))
  symlinkSync(join(outside, 'p14_target.md'), join(w1, 'features', 'p14_link.md'))
  const mk = spawnSync('mkfifo', [join(w1, 'features', 'p15_fifo.md')])
  expect(mk.status).toBe(0)
  registry('w1', w1, 'ref: refs/heads/feature/p10-x\n')

  // registry entry pointing outside the trusted dir: must be ignored
  mkdirSync(join(outside, 'w2', 'features'), { recursive: true })
  writeFileSync(join(outside, 'w2', 'features', 'p20_evil.md'), spec('P20 EVIL'))
  registry('w2', join(outside, 'w2'), 'ref: refs/heads/evil\n')
  // inside the trusted dir but not a wN name: ignored
  mkdirSync(join(trusted, 'notaslot', 'features'), { recursive: true })
  writeFileSync(join(trusted, 'notaslot', 'features', 'p21_x.md'), spec('P21'))
  registry('notaslot', join(trusted, 'notaslot'), 'ref: refs/heads/x\n')

  // w3: features/ is a symlink out
  const w3 = join(trusted, 'w3')
  mkdirSync(w3)
  mkdirSync(join(outside, 'w3-features'))
  writeFileSync(join(outside, 'w3-features', 'p30_escape.md'), spec('P30 ESCAPE'))
  symlinkSync(join(outside, 'w3-features'), join(w3, 'features'))
  registry('w3', w3, 'ref: refs/heads/w3\n')
})

afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('#1 the collector never runs git or checkout code', () => {
  it('list: planted fsmonitor, hook and a git on PATH never execute', () => {
    const r = run('list')
    expect(r.status, r.stderr).toBe(0)
    expect(existsSync(marker)).toBe(false)
    JSON.parse(r.stdout)
  })

  it('spec: same', () => {
    run('spec w1 p10')
    expect(existsSync(marker)).toBe(false)
  })

  it('lists main and w1 with branches from HEAD, nothing from untrusted registry entries', () => {
    const out = JSON.parse(run('list').stdout)
    const slots = out.worktrees.map((w: { slot: string }) => w.slot)
    expect(slots).toEqual(expect.arrayContaining(['main', 'w1']))
    expect(slots).not.toContain('w2')
    expect(slots).not.toContain('notaslot')
    expect(out.worktrees.find((w: { slot: string }) => w.slot === 'main').branch).toBe('main')
    expect(out.worktrees.find((w: { slot: string }) => w.slot === 'w1').branch).toBe('feature/p10-x')
    expect(run('list').stdout).not.toContain('EVIL')
    expect(run('spec w2 p20').status).toBe(4)
  })

  it('a features/ symlinked out of the worktree lists nothing', () => {
    const out = JSON.parse(run('list').stdout)
    const w3 = out.worktrees.find((w: { slot: string }) => w.slot === 'w3')
    expect(w3?.features ?? []).toEqual([])
    expect(run('spec w3 p30').status).toBe(4)
  })
})

describe('#2 file reads are fd-based and cannot be tricked', () => {
  it('a FIFO named like a spec neither blocks nor is listed; a symlinked spec is not listed or served', () => {
    const r = run('list', 5000)
    expect(r.error).toBeUndefined()
    expect(r.status).toBe(0)
    const ids = JSON.parse(r.stdout).worktrees.find((w: { slot: string }) => w.slot === 'w1').features.map((f: { id: string }) => f.id)
    expect(ids).toContain('p10_w1')
    expect(ids).not.toContain('p15_fifo')
    expect(ids).not.toContain('p14_link')
    const s = run('spec w1 p15', 5000)
    expect(s.error).toBeUndefined()
    expect(s.status).toBe(4)
    const l = run('spec w1 p14', 5000)
    expect(l.status).toBe(4)
    expect(l.stdout).not.toContain('SECRET')
  })

  it('serves a real spec and one from done/', () => {
    const a = JSON.parse(run('spec w1 p10').stdout)
    expect(a.content).toContain('body text')
    const b = JSON.parse(run('spec w1 p11').stdout)
    expect(b.content).toContain('P11 in done')
  })
})

describe('medium: non-finite rank is a per-feature fallback, output stays valid JSON', () => {
  it('nan and inf ranks become 999 and the list still parses', () => {
    const r = run('list')
    const feats = JSON.parse(r.stdout).worktrees.find((w: { slot: string }) => w.slot === 'w1').features
    for (const id of ['p12_nan', 'p13_inf']) expect(feats.find((f: { id: string }) => f.id === id).rank).toBe(999)
    expect(r.stdout).not.toMatch(/NaN|Infinity/)
  })
})
