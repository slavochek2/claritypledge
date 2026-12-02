import { readOnlyNote } from '../lib/readOnly'

// No feature given means the original P1507 meaning: a private spec.
export function ReadOnlyNote({
  feature = { private: true },
}: {
  feature?: { private?: boolean; remoteReadOnly?: boolean; remoteHost?: string }
}) {
  return (
    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
      {readOnlyNote(feature)}
    </div>
  )
}
