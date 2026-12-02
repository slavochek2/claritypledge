// P1759 round 3 (selector). The vitest env is node with no DOM, so these are source-structure checks on
// App.tsx, not rendered-behaviour tests; real rendering is unproven here (no browser run).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const src = readFileSync(join(__dirname, '..', '..', 'App.tsx'), 'utf-8')

describe('HIGH 2: the selector survives a remote selection that is offline or empty', () => {
  it('renders whenever a remote slot is selected, not only when a host lists slots', () => {
    expect(src).toMatch(/worktrees\.length > 1 \|\| isRemoteSelected \|\| remoteHosts\.some/)
  })
  it('keeps the selected remote id as an option when no host lists it', () => {
    expect(src).toMatch(/\(unavailable\)/)
    expect(src).toMatch(/isRemoteSelected && selectedWorktree &&/)
  })
  it('selecting a remote slot uses board-local loading, never the global loading that unmounts the selector', () => {
    const m = src.match(/const changeWorktree = \(path: string\) => \{[\s\S]*?\n {2}\}\n/)
    expect(m).toBeTruthy()
    const body = m![0]
    expect(body).toMatch(/isRemoteWorktreeId\(path\)/)
    expect(body).toMatch(/setBoardLoading\(true\)/)
    // setLoading(true) only in the local branch
    const remoteBranch = body.split('} else {')[0]
    expect(remoteBranch).not.toMatch(/setLoading\(true\)/)
  })
  it('clears remoteError when switching to local', () => {
    const body = src.match(/const changeWorktree = \(path: string\) => \{[\s\S]*?\n {2}\}\n/)![0]
    expect(body.split('} else {')[1]).toMatch(/setRemoteError\(null\)/)
  })
  it('refresh on a remote board does not trip the global loading either', () => {
    expect(src).toMatch(/if \(isRemoteSelected\) setBoardLoading\(true\)\s*\n\s*else setLoading\(true\)/)
  })
})

describe('LOW: Retry is a primary button (P1529 G1)', () => {
  it('the remote Retry button is kb-btn primary', () => {
    expect(src).toMatch(/className="kb-btn primary">\s*Retry/)
  })
})
