// P1759: metered-services Rule 3. A hidden tab makes zero remote requests.
import { describe, it, expect, vi } from 'vitest'
import { pollRemoteHostsOnce, startRemotePolling, type VisibilityDoc } from '../remotePolling'

function fakeDoc(state: string) {
  const listeners = new Set<() => void>()
  const doc: VisibilityDoc = {
    visibilityState: state,
    addEventListener: (_t, cb) => void listeners.add(cb),
    removeEventListener: (_t, cb) => void listeners.delete(cb),
  }
  return {
    doc,
    set(next: string) {
      doc.visibilityState = next
      listeners.forEach((cb) => cb())
    },
    listenerCount: () => listeners.size,
  }
}

const okFetch = () =>
  vi.fn(async () => ({ ok: true, json: async () => ({ hosts: [{ host: 'devbox' }] }) }) as unknown as Response)

describe('pollRemoteHostsOnce', () => {
  it('makes zero requests while hidden', async () => {
    const f = okFetch()
    expect(await pollRemoteHostsOnce({ visibilityState: 'hidden' }, f as unknown as typeof fetch)).toBeNull()
    expect(await pollRemoteHostsOnce({ visibilityState: 'hidden' }, f as unknown as typeof fetch, true)).toBeNull()
    expect(f).not.toHaveBeenCalled()
  })

  it('fetches and returns hosts while visible; null on failure', async () => {
    const f = okFetch()
    expect(await pollRemoteHostsOnce({ visibilityState: 'visible' }, f as unknown as typeof fetch)).toEqual([{ host: 'devbox' }])
    expect(f).toHaveBeenCalledWith('/api/remote-worktrees')
    const bad = vi.fn(async () => {
      throw new Error('net')
    })
    expect(await pollRemoteHostsOnce({ visibilityState: 'visible' }, bad as unknown as typeof fetch)).toBeNull()
  })
})

describe('startRemotePolling', () => {
  it('hidden from the start: initial poll, interval ticks and nothing else reach the network', async () => {
    const d = fakeDoc('hidden')
    const f = okFetch()
    let tick: () => void = () => {}
    const stop = startRemotePolling({
      doc: d.doc,
      poll: () => void pollRemoteHostsOnce(d.doc, f as unknown as typeof fetch),
      setIntervalFn: (cb) => ((tick = cb), 1),
      clearIntervalFn: () => {},
    })
    tick()
    tick()
    expect(f).not.toHaveBeenCalled()
    stop()
  })

  it('resumes on becoming visible, goes silent again when hidden, and cleans up', async () => {
    const d = fakeDoc('hidden')
    const f = okFetch()
    let tick: () => void = () => {}
    const cleared: unknown[] = []
    const stop = startRemotePolling({
      doc: d.doc,
      poll: () => void pollRemoteHostsOnce(d.doc, f as unknown as typeof fetch),
      setIntervalFn: (cb) => ((tick = cb), 42),
      clearIntervalFn: (id) => void cleared.push(id),
    })
    d.set('visible')
    expect(f).toHaveBeenCalledTimes(1)
    tick()
    expect(f).toHaveBeenCalledTimes(2)
    d.set('hidden')
    tick()
    expect(f).toHaveBeenCalledTimes(2)
    stop()
    expect(d.listenerCount()).toBe(0)
    expect(cleared).toEqual([42])
  })
})
