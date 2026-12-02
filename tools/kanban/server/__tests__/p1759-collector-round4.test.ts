// P1759 round 4 (collector): repo dir gets the same lstat chain check, completed_at passthrough, fd close on raise.
import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { spawnSync } from 'child_process'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync, rmSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

const SCRIPT = resolve(process.cwd(), '..', '..', 'scripts', 'devbox', 'kanban-collector.sh')
let base: string
let repo: string
let trusted: string

const spec = (extra: string) => `---\nstatus: done\ntype: task\nrank: 5\n${extra}---\n\n# T\n`

function run(cmd: string, env: Record<string, string> = {}) {
  return spawnSync('bash', [SCRIPT], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, DEVBOX_REPO_DIR: repo, DEVBOX_WORKTREES_DIR: trusted, DEVBOX_HOST_ID: 'devbox', SSH_ORIGINAL_COMMAND: cmd, ...env } as NodeJS.ProcessEnv,
    encoding: 'utf-8',
    timeout: 8000,
  })
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-coll-r4-')))
  repo = join(base, 'repo')
  trusted = join(base, 'trusted')
  for (const d of [join(repo, '.git'), trusted, join(trusted, 'w1', 'features')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  const reg = join(repo, '.git', 'worktrees', 'w1')
  mkdirSync(reg, { recursive: true })
  writeFileSync(join(reg, 'gitdir'), `${join(trusted, 'w1')}/.git\n`)
  writeFileSync(join(reg, 'HEAD'), 'ref: refs/heads/b\n')
  writeFileSync(join(trusted, 'w1', 'features', 'p950_done.md'), spec('completed_at: "2026-11-30"\n'))
  writeFileSync(join(trusted, 'w1', 'features', 'p951_bad.md'), spec('completed_at: <script>\n'))
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('round 4 collector', () => {
  it('#6 DEVBOX_REPO_DIR: symlinked repo, symlinked ancestor and relative path are rejected; the real one works', () => {
    symlinkSync(repo, join(base, 'repo-link'))
    const a = run('list', { DEVBOX_REPO_DIR: join(base, 'repo-link') })
    expect(a.status).toBe(2)
    expect(a.stdout).toBe('')
    symlinkSync(base, join(base, 'base-link'))
    expect(run('list', { DEVBOX_REPO_DIR: join(base, 'base-link', 'repo') }).status).toBe(2)
    expect(run('list', { DEVBOX_REPO_DIR: 'repo' }).status).toBe(2)
    expect(run('list').status).toBe(0)
  })

  it('#3 completed_at is emitted when it is a date, null otherwise', () => {
    const w = JSON.parse(run('list').stdout).worktrees.find((x: { slot: string }) => x.slot === 'w1')
    expect(w.features.find((f: { id: string }) => f.id === 'p950_done').completed_at).toBe('2026-11-30')
    expect(w.features.find((f: { id: string }) => f.id === 'p951_bad').completed_at).toBeNull()
  })

  it('#8 spec_dirs closes the fds it opened when it raises', () => {
    expect(readFileSync(SCRIPT, 'utf-8')).toMatch(/except BaseException:\s*\n\s*close_all\(out\)/)
  })
})
