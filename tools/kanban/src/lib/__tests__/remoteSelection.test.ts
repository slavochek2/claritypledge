// P1759 review fixes #8 (refresh keeps an online remote selection), #9 (stale responses ignored),
// #10 (Content/Pipeline stay local), #11 (offline error not "No content"), #12 (read-only note wording).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  isRemoteWorktreeId,
  keepSelectionOnRefresh,
  localScopeWorktree,
  createLatestGuard,
  featuresErrorScope,
} from '../remoteSelection'
import { readOnlyNote, PRIVATE_READONLY_NOTE, contentLoadMessage } from '../readOnly'

describe('#8 refresh keeps a remote selection', () => {
  const local = ['/repo', '/repo/.claude/worktrees/w1']
  it('keeps a remote ID even though /api/worktrees (local only) never lists it', () => {
    expect(keepSelectionOnRefresh('refresh', 'devbox:w1', local)).toBe(true)
  })
  it('still keeps a live local selection and drops a vanished one', () => {
    expect(keepSelectionOnRefresh('refresh', '/repo/.claude/worktrees/w1', local)).toBe(true)
    expect(keepSelectionOnRefresh('refresh', '/repo/.claude/worktrees/w9', local)).toBe(false)
  })
  it('mount always re-snaps, even for a stored remote ID', () => {
    expect(keepSelectionOnRefresh('mount', 'devbox:w1', local)).toBe(false)
    expect(keepSelectionOnRefresh('refresh', null, local)).toBe(false)
  })
  it('recognises only host:slot ids', () => {
    expect(isRemoteWorktreeId('devbox:w1')).toBe(true)
    expect(isRemoteWorktreeId('/Users/x/devbox:w1')).toBe(false)
    expect(isRemoteWorktreeId('C:w1')).toBe(false)
    expect(isRemoteWorktreeId(null)).toBe(false)
  })
})

describe('#9 superseded responses are ignored', () => {
  it('only the most recently started request is current', () => {
    const g = createLatestGuard()
    const a = g.begin()
    expect(g.isLatest(a)).toBe(true)
    const b = g.begin()
    expect(g.isLatest(a)).toBe(false)
    expect(g.isLatest(b)).toBe(true)
  })
})

describe('#10 Content and Pipeline pages stay in local scope', () => {
  it('drops a remote id and passes a local path through', () => {
    expect(localScopeWorktree('devbox:w1')).toBeUndefined()
    expect(localScopeWorktree('/repo/.claude/worktrees/w1')).toBe('/repo/.claude/worktrees/w1')
    expect(localScopeWorktree(null)).toBeUndefined()
  })
})

describe('round 2 #4: a failed remote board load is an inline state, never the whole-app error page', () => {
  it('remote failures are inline, local failures keep the page error', () => {
    expect(featuresErrorScope(true)).toBe('inline')
    expect(featuresErrorScope(false)).toBe('page')
  })

  it('App.tsx routes the remote failure to remoteError and renders a Retry that is not auto-triggered', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf-8')
    expect(src).toContain('featuresErrorScope(isRemoteSelected)')
    expect(src).toMatch(/setRemoteError\(/)
    // the banner has its own Retry, and no effect lists remoteError as a dependency (no retry loop)
    expect(src).toMatch(/role="alert"[\s\S]{0,600}Retry/)
    expect(src).not.toMatch(/\[[^\]]*\bremoteError\b[^\]]*\]\s*\)/)
  })
})

describe('round 2: the dialog resets and drops stale content responses on a card switch', () => {
  it('CardDialog clears body/error/loading first and checks the latest-guard before every state write', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'components', 'CardDialog.tsx'), 'utf-8')
    const effect = src.slice(src.indexOf('const ticket = contentGuard.begin()'))
    expect(effect).toContain("setContent('')")
    expect(effect.indexOf("setContent('')")).toBeLessThan(effect.indexOf('const fetchContent'))
    expect(effect.indexOf('setLoadingContent(true)')).toBeLessThan(effect.indexOf('const fetchContent'))
    // every later state write sits behind an isLatest check
    const writes = effect.slice(effect.indexOf('const fetchContent')).match(/setContent\(data|setContentError\(|setLoadingContent\(false\)/g) ?? []
    const guards = effect.slice(effect.indexOf('const fetchContent')).match(/contentGuard\.isLatest\(ticket\)/g) ?? []
    expect(writes.length).toBeGreaterThan(0)
    expect(guards.length).toBeGreaterThanOrEqual(writes.length)
  })
})

describe('#12 read-only note wording', () => {
  it('private specs keep the private note; remote cards say they are remote', () => {
    expect(readOnlyNote({ private: true })).toBe(PRIVATE_READONLY_NOTE)
    const remote = readOnlyNote({ remoteReadOnly: true, remoteHost: 'devbox' } as never)
    expect(remote).not.toMatch(/private/i)
    expect(remote).toMatch(/devbox/)
    expect(remote).toMatch(/read-only/i)
  })
})

describe('#11 content load failures', () => {
  it('a remote 503 reads as offline, not "No content"', () => {
    expect(contentLoadMessage(503, true)).toMatch(/offline/i)
    expect(contentLoadMessage(503, true)).not.toMatch(/no content/i)
  })
  it('round 2: busy, missing and offline read differently', () => {
    const busy = contentLoadMessage(503, true, { busy: true })
    const missing = contentLoadMessage(404, true, { missing: true })
    const offline = contentLoadMessage(503, true, { offline: true })
    expect(busy).toMatch(/busy/i)
    expect(busy).not.toMatch(/offline/i)
    expect(missing).toMatch(/not found/i)
    expect(offline).toMatch(/offline/i)
    expect(new Set([busy, missing, offline]).size).toBe(3)
  })
  it('other failures say the load failed; success gives no message', () => {
    expect(contentLoadMessage(500, false)).toMatch(/could not load/i)
    expect(contentLoadMessage(403, false)).toMatch(/could not load/i)
    expect(contentLoadMessage(200, false)).toBeNull()
  })
})
