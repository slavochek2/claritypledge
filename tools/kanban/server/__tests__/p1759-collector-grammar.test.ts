// P1759: the forced-command collector rejects hostile SSH_ORIGINAL_COMMAND values before doing anything.
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'child_process'
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync, existsSync, rmSync, realpathSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

const SCRIPT = resolve(process.cwd(), '..', '..', 'scripts', 'devbox', 'kanban-collector.sh')

function run(cmd: string | undefined, env: Record<string, string> = {}) {
  const e: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, ...env }
  if (cmd !== undefined) e.SSH_ORIGINAL_COMMAND = cmd
  return spawnSync('bash', [SCRIPT], { env: e, encoding: 'utf-8', timeout: 20_000 })
}

describe('P1759 kanban-collector.sh grammar', () => {
  const sentinelDir = realpathSync(mkdtempSync(join(tmpdir(), 'p1757-coll-')))
  const pwned = join(sentinelDir, 'pwned')

  const hostile = [
    '',
    'list; touch ' + pwned,
    'list && touch ' + pwned,
    'list | cat',
    'list $(touch ' + pwned + ')',
    'list `touch ' + pwned + '`',
    'list\ntouch ' + pwned,
    'list\tx',
    'list ',
    ' list',
    'LIST',
    'bash -c id',
    'cat /etc/passwd',
    'holds extra',
    'holds',
    'spec w1',
    'spec w1 p1 extra',
    'spec ../../etc p1756',
    'spec w1 ../p1756',
    'spec w1 p1756; id',
    'spec w1 p1234567',
    'spec w1 pabc',
    'spec W1 p1756',
    'spec * p1756',
  ]

  for (const cmd of hostile) {
    it(`rejects ${JSON.stringify(cmd)} with exit 2 and runs nothing`, () => {
      const r = run(cmd)
      expect(r.status).toBe(2)
      expect(r.stdout).toBe('')
      expect(existsSync(pwned)).toBe(false)
    })
  }

  it('#4 `holds` is not part of this collector: rejected, and checkout code is never executed', () => {
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-repo-')))
    const marker = join(repo, 'git-ops-ran')
    mkdirSync(join(repo, 'scripts'))
    writeFileSync(join(repo, 'scripts', 'git-ops.sh'), `#!/bin/sh\ntouch "${marker}"\necho "HOLDS none"\n`)
    chmodSync(join(repo, 'scripts', 'git-ops.sh'), 0o755)
    try {
      const r = run('holds', { DEVBOX_REPO_DIR: repo })
      expect(r.status).toBe(2)
      expect(existsSync(marker)).toBe(false)
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('collector source never invokes a script from the checkout', () => {
    const src = readFileSync(SCRIPT, 'utf-8')
    expect(src).not.toMatch(/git-ops\.sh/)
  })

  it('rejects when no command is supplied at all', () => {
    expect(run(undefined).status).toBe(2)
  })

  it('accepts the allowlisted `list` and emits JSON with a worktrees array (non-git root: empty)', () => {
    const r = run('list', { DEVBOX_REPO_DIR: sentinelDir, DEVBOX_WORKTREES_DIR: sentinelDir, DEVBOX_HOST_ID: 'devbox' })
    expect(r.status, r.stderr).toBe(0)
    const out = JSON.parse(r.stdout)
    expect(out.host).toBe('devbox')
    expect(out.worktrees).toEqual([])
  })

  it('cleanup', () => rmSync(sentinelDir, { recursive: true, force: true }))
})
