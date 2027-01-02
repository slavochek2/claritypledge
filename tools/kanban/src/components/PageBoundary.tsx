// P1991: one page that cannot be drawn says so, and the side menu goes on working. Without this, one bad
// card (a tag that was a number) left the whole board blank.

import { Component, type ReactNode } from 'react'

/** Give it `key={page}`: another page starts clean. */
export class PageBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div role="alert" style={{ padding: 40, textAlign: 'center', color: 'var(--text-secondary)' }}>
        <p style={{ margin: 0, fontWeight: 600, color: 'var(--cp-fg)' }}>This page could not be shown</p>
        <p style={{ margin: '8px 0 16px', overflowWrap: 'anywhere' }}>{this.state.error.message}</p>
        <button type="button" className="kb-btn primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    )
  }
}
