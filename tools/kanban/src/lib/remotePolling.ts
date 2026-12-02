// P1759: remote-worktree polling, extracted from App.tsx so the hidden-tab rule is unit-testable.
// Metered-services Rule 3: zero requests while document.visibilityState === 'hidden'.

export interface VisibilityDoc {
  visibilityState: string
  addEventListener: (type: 'visibilitychange', cb: () => void) => void
  removeEventListener: (type: 'visibilitychange', cb: () => void) => void
}

export const REMOTE_POLL_INTERVAL_MS = 30_000

/** One poll. Makes NO network call while the tab is hidden. Returns the hosts array, or null. */
export async function pollRemoteHostsOnce<H = unknown>(
  doc: Pick<VisibilityDoc, 'visibilityState'> | undefined,
  fetchFn: typeof fetch,
  refresh = false
): Promise<H[] | null> {
  if (doc && doc.visibilityState === 'hidden') return null
  try {
    const url = refresh ? '/api/remote-worktrees?refresh=true' : '/api/remote-worktrees'
    const res = await fetchFn(url)
    if (!res.ok) return null
    const data = await res.json()
    return Array.isArray(data?.hosts) ? (data.hosts as H[]) : null
  } catch {
    return null // best-effort; never stall the local board
  }
}

/** Poll now, on becoming visible, and on an interval. Every path re-checks visibility. Returns stop(). */
export function startRemotePolling(opts: {
  doc: VisibilityDoc
  poll: () => void
  intervalMs?: number
  setIntervalFn?: (cb: () => void, ms: number) => unknown
  clearIntervalFn?: (id: unknown) => void
}): () => void {
  const { doc, poll } = opts
  const setI = opts.setIntervalFn ?? ((cb, ms) => setInterval(cb, ms))
  const clearI = opts.clearIntervalFn ?? ((id) => clearInterval(id as ReturnType<typeof setInterval>))
  const ifVisible = () => {
    if (doc.visibilityState === 'visible') poll()
  }
  poll() // pollRemoteHostsOnce itself no-ops when hidden
  doc.addEventListener('visibilitychange', ifVisible)
  const timer = setI(ifVisible, opts.intervalMs ?? REMOTE_POLL_INTERVAL_MS)
  return () => {
    doc.removeEventListener('visibilitychange', ifVisible)
    clearI(timer)
  }
}
