// A private spec is read-only on this board: the API refuses every write to it (403).
export const PRIVATE_READONLY_NOTE = 'Private spec — read-only here'

export function isReadOnlyFeature(feature: { private?: boolean; remoteReadOnly?: boolean }): boolean {
  return feature.private === true || feature.remoteReadOnly === true
}

/** Private and remote cards can neither be dragged nor moved: every write path checks this. */
export function isDraggableFeature(feature: { private?: boolean; remoteReadOnly?: boolean }): boolean {
  return !isReadOnlyFeature(feature)
}

/** The note shown on a read-only card: private specs and remote (cloud devbox) specs say different things. */
export function readOnlyNote(feature: { private?: boolean; remoteReadOnly?: boolean; remoteHost?: string }): string {
  if (feature.remoteReadOnly === true) {
    return `Remote spec on ${feature.remoteHost || 'a cloud devbox'} — read-only here`
  }
  return PRIVATE_READONLY_NOTE
}

/** Message for a failed content fetch (null when it succeeded). A remote 503 means the host is offline. */
export function contentLoadMessage(
  status: number,
  remote: boolean,
  body?: { busy?: boolean; missing?: boolean; offline?: boolean }
): string | null {
  if (status >= 200 && status < 300) return null
  if (remote && body?.busy) return 'Remote host is busy — try again in a moment'
  if (remote && (body?.missing || status === 404)) return 'Spec not found on the remote worktree'
  if (remote && status === 503) return 'Remote host is offline — spec content unavailable'
  return `Could not load content (HTTP ${status})`
}
