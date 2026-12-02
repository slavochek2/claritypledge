// P1759 round 6 UI. Node env, no DOM: source-structure checks, not rendered behaviour (no browser run).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const app = readFileSync(join(__dirname, '..', '..', 'App.tsx'), 'utf-8')
const refresh = app.slice(app.indexOf('{/* Refresh button */}'), app.indexOf('title="Refresh"'))

describe('round 6 UI', () => {
  it('#2 manual Refresh awaits the features refresh before refreshing the remote worktree list', () => {
    expect(refresh).toMatch(/onClick=\{async \(\) =>/)
    const iFeat = refresh.indexOf('await fetchFeatures(true)')
    const iRemote = refresh.indexOf('fetchRemoteWorktrees(true)')
    expect(iFeat).toBeGreaterThan(-1)
    expect(iRemote).toBeGreaterThan(iFeat)
  })
  it('#4 Refresh on a remote board does not fetch the local inbox', () => {
    expect(refresh).toMatch(/config\.inboxEnabled && !isRemoteSelected\) fetchInbox\(\)/)
  })
})
