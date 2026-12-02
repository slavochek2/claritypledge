// P1759 round 6 (collector): the size cap never exits 3 while any list could fit.
import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { spawnSync } from 'child_process'
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

const SCRIPT = resolve(process.cwd(), '..', '..', 'scripts', 'devbox', 'kanban-collector.sh')
let base: string
let repo: string
let trusted: string

function run(env: Record<string, string> = {}) {
  return spawnSync('bash', [SCRIPT], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, DEVBOX_REPO_DIR: repo, DEVBOX_WORKTREES_DIR: trusted, DEVBOX_HOST_ID: 'devbox', SSH_ORIGINAL_COMMAND: 'list', ...env } as NodeJS.ProcessEnv,
    encoding: 'utf-8',
    timeout: 8000,
  })
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-coll-r6-')))
  repo = join(base, 'repo')
  trusted = join(base, 'trusted')
  for (const d of [join(repo, '.git'), trusted, join(trusted, 'w1', 'features'), join(trusted, 'w2', 'features')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  for (const w of ['w1', 'w2']) {
    const reg = join(repo, '.git', 'worktrees', w)
    mkdirSync(reg, { recursive: true })
    writeFileSync(join(reg, 'gitdir'), `${join(trusted, w)}/.git\n`)
    writeFileSync(join(reg, 'HEAD'), 'ref: refs/heads/b\n')
    // varied name lengths so feature sizes differ and the estimate drifts differently per cap
    for (let n = 0; n < 40; n++) {
      writeFileSync(join(trusted, w, 'features', `p${100 + n}_${'x'.repeat(n % 7)}${w}.md`), `---\nstatus: week\nrank: ${n}\n---\n\n# T${n} ${'y'.repeat(n % 5)}\n`)
    }
  }
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('round 6 #1: the cap never exits 3 for size', () => {
  it('every cap in a sweep gives valid JSON within the cap (estimate vs real size cannot cause exit 3)', () => {
    const full = run()
    expect(full.status).toBe(0)
    const fullSize = Buffer.byteLength(full.stdout, 'utf-8')
    // the smallest cap that can ever fit: no features at all
    const emptyCap = 400
    let truncatedRuns = 0
    for (let cap = emptyCap; cap < fullSize; cap += Math.ceil((fullSize - emptyCap) / 90)) {
      const r = run({ DEVBOX_MAX_LIST_BYTES: String(cap) })
      // exit 3 is legitimate only when even a list with no features is over the cap
      if (r.status === 3 && !r.stderr.includes('even with no features')) throw new Error(`cap ${cap}: exit 3 (${r.stderr})`)
      if (r.status !== 0) continue // below even the empty-list size: out of scope
      expect(Buffer.byteLength(r.stdout.trim(), 'utf-8')).toBeLessThanOrEqual(cap)
      JSON.parse(r.stdout)
      truncatedRuns++
    }
    expect(truncatedRuns).toBeGreaterThan(30)
  }, 60000)

  it('a fine-grained sweep around one cap (one-byte steps) never exits 3', () => {
    const fullSize = Buffer.byteLength(run().stdout, 'utf-8')
    const mid = Math.floor(fullSize * 0.6)
    for (let cap = mid; cap < mid + 40; cap++) {
      const r = run({ DEVBOX_MAX_LIST_BYTES: String(cap) })
      expect(r.status, `cap ${cap}: ${r.stderr}`).toBe(0)
      expect(Buffer.byteLength(r.stdout.trim(), 'utf-8')).toBeLessThanOrEqual(cap)
    }
  }, 60000)
})
