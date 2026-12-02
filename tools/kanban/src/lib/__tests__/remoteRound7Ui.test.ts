// P1759 round 7 UI: remote selection is a Board/Focus concept only. Node env, no DOM: source-structure checks.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const app = readFileSync(join(__dirname, '..', '..', 'App.tsx'), 'utf-8')

describe('round 7 UI', () => {
  it('the round-6 select-value override is gone: the select always shows the real selection', () => {
    expect(app).toMatch(/value=\{selectedWorktree \|\| ''\}/)
    expect(app).not.toMatch(/isRemoteSelected && \(currentPage === 'content'/)
  })
  it('entering a non-board page with a remote slot selected resets to the local current worktree', () => {
    expect(app).toMatch(/const remoteScopePage = currentPage === 'board' \|\| currentPage === 'focus'/)
    const eff = app.slice(app.indexOf('if (isRemoteSelected && !remoteScopePage && localFallbackWorktree)'), app.indexOf('const toggleSidebar'))
    expect(eff).toMatch(/localFallbackWorktree\) \{/) // no-ops until worktrees are populated
    expect(eff).not.toMatch(/setLoading\(|changeWorktree\(/) // never the global full-screen loading
    expect(eff).toMatch(/setSelectedWorktree\(localFallbackWorktree\)/)
    expect(eff).toMatch(/setBoardLoading\(false\)/)
    expect(app).toMatch(/localFallbackWorktree = worktrees\.find\(\(w\) => w\.isCurrent\)\?\.path \?\? worktrees\[0\]\?\.path/)
  })
  it('remote error, loading and truncated banners render only on Board/Focus', () => {
    expect(app).toMatch(/isRemoteSelected && remoteScopePage && remoteError/)
    expect(app).toMatch(/isRemoteSelected && remoteScopePage && !remoteError && !boardLoading/)
    expect(app).toMatch(/isRemoteSelected && remoteScopePage && boardLoading/)
  })
  it('the remote optgroup renders only on Board/Focus', () => {
    expect(app).toMatch(/\{remoteScopePage && \(isRemoteSelected \|\| remoteHosts\.some/)
  })
})
