// P1759 round 2 #5: the final read, write and move go through the validated REAL path with O_NOFOLLOW and an
// identity re-check, so a file swapped for a symlink between validation and use is refused.
import { describe, it, beforeEach, afterEach, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync, rmSync, readFileSync, unlinkSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { containedIo } from '../api'

let root: string
let outside: string
let feats: string
let file: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-io-root-')))
  outside = realpathSync(mkdtempSync(join(tmpdir(), 'p1759-io-out-')))
  feats = join(root, 'features')
  mkdirSync(feats)
  file = join(feats, 'p1_a.md')
  writeFileSync(file, 'original')
  writeFileSync(join(outside, 'target.md'), 'OUTSIDE SECRET')
})
afterEach(() => {
  containedIo.afterValidate = null
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

const swapForSymlink = () => {
  unlinkSync(file)
  symlinkSync(join(outside, 'target.md'), file)
}

describe('containedIo', () => {
  it('reads and writes an ordinary contained file', () => {
    expect(containedIo.read(root, feats, file)).toBe('original')
    containedIo.write(root, feats, file, 'updated')
    expect(readFileSync(file, 'utf-8')).toBe('updated')
  })

  it('refuses a file that is already a symlink', () => {
    swapForSymlink()
    expect(() => containedIo.read(root, feats, file)).toThrow()
    expect(() => containedIo.write(root, feats, file, 'pwn')).toThrow()
    expect(readFileSync(join(outside, 'target.md'), 'utf-8')).toBe('OUTSIDE SECRET')
  })

  it('read: a swap to a symlink AFTER validation is refused, nothing outside is returned', () => {
    containedIo.afterValidate = swapForSymlink
    let got: string | null = null
    try {
      got = containedIo.read(root, feats, file)
    } catch {
      /* refused */
    }
    expect(got).not.toBe('OUTSIDE SECRET')
    expect(got).toBeNull()
  })

  it('write: a swap to a symlink AFTER validation is refused, the outside file is untouched', () => {
    containedIo.afterValidate = swapForSymlink
    expect(() => containedIo.write(root, feats, file, 'pwn')).toThrow()
    expect(readFileSync(join(outside, 'target.md'), 'utf-8')).toBe('OUTSIDE SECRET')
  })

  it('private files are only served from the features subtrees, not from anywhere in a checkout', () => {
    const repoRoot = join(process.cwd(), '..', '..')
    expect(containedIo.isPrivateFile(join(repoRoot, 'package.json'))).toBe(false)
    expect(containedIo.isPrivateFile(join(repoRoot, 'tools', 'kanban', 'server', 'api.ts'))).toBe(false)
    expect(containedIo.isPrivateFile(join(repoRoot, 'features', 'done', 'INDEX.md'))).toBe(true)
  })

  it('move: renames the resolved real paths and refuses a destination that resolves outside', async () => {
    mkdirSync(join(feats, 'done'))
    const moved = await containedIo.move(root, feats, file, join(feats, 'done', 'p1_a.md'))
    expect(moved).toBe(join(feats, 'done', 'p1_a.md'))
    expect(existsSync(file)).toBe(false)

    const f2 = join(feats, 'p2_b.md')
    writeFileSync(f2, 'two')
    rmSync(join(feats, 'done'), { recursive: true })
    symlinkSync(outside, join(feats, 'done'))
    await expect(containedIo.move(root, feats, f2, join(feats, 'done', 'p2_b.md'))).rejects.toThrow()
    expect(existsSync(f2)).toBe(true)
    expect(existsSync(join(outside, 'p2_b.md'))).toBe(false)
  })
})
