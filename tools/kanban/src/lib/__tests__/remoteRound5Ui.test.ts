// P1759 round 5 UI. Node env, no DOM: source-structure checks, not rendered behaviour (no browser run).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const comp = (f: string) => readFileSync(join(__dirname, '..', '..', 'components', f), 'utf-8')
const app = readFileSync(join(__dirname, '..', '..', 'App.tsx'), 'utf-8')

describe('round 5 UI', () => {
  it('#1 FocusPage row has no Open in VS Code control that could reach a remote spec', () => {
    // FocusPage itself renders no VS Code button; its only route there is the card dialog, which hides it for remote specs.
    expect(comp('FocusPage.tsx')).not.toMatch(/VS Code|openInVSCode|\/api\/open/)
    expect(comp('CardDialog.tsx')).toMatch(/readOnly \? 'Not available for read-only specs'/)
  })
  it('#2 the local inbox column is not rendered while a remote worktree is selected', () => {
    expect(app).toMatch(/viewMode === 'active' && config\.inboxEnabled && !isRemoteSelected && \(/)
  })
})
