// P1759: pure selection logic for remote (cloud-devbox) worktrees, kept out of App.tsx so it is testable.

const REMOTE_WT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}:(main|w[0-9]+)$/

export function isRemoteWorktreeId(value: string | null | undefined): boolean {
  return typeof value === 'string' && REMOTE_WT_ID_RE.test(value)
}

/**
 * After /api/worktrees (local only) is re-read, should the current selection stay?
 * A remote id is never in the local list, so it must be kept; its online/offline state is shown by the
 * remote host badge instead of ejecting the user to the local board.
 */
export function keepSelectionOnRefresh(
  mode: 'mount' | 'refresh',
  selected: string | null | undefined,
  localPaths: string[]
): boolean {
  if (mode !== 'refresh' || !selected) return false
  return isRemoteWorktreeId(selected) || localPaths.includes(selected)
}

/** Content and Pipeline pages only know local checkouts: a remote id is never forwarded to them. */
export function localScopeWorktree(selected: string | null | undefined): string | undefined {
  if (!selected || isRemoteWorktreeId(selected)) return undefined
  return selected
}

/** Where a failed board load is shown: a remote host being down is inline state, never the whole-app error page. */
export function featuresErrorScope(isRemoteSelected: boolean): 'inline' | 'page' {
  return isRemoteSelected ? 'inline' : 'page'
}

/** Latest-request-wins guard: a response that is not the latest started request must be dropped. */
export function createLatestGuard() {
  let latest = 0
  return {
    begin: () => ++latest,
    isLatest: (n: number) => n === latest,
  }
}
