// P1759 round 4 UI. Node env, no DOM: source-structure checks, not rendered behaviour (no browser run).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const src = readFileSync(join(__dirname, '..', '..', 'App.tsx'), 'utf-8')
const card = readFileSync(join(__dirname, '..', '..', 'components', 'Card.tsx'), 'utf-8')
const changeBody = src.match(/const changeWorktree = \(path: string\) => \{[\s\S]*?\n {2}\}\n/)![0]

describe('round 4 UI', () => {
  it('#1 Card hides Open in VS Code for remote read-only cards', () => {
    expect(card).toMatch(/isHovered && feature\.remoteReadOnly !== true && \(/)
  })
  it('#2 a remote switch clears the old cards; a local switch resets board loading', () => {
    expect(changeBody.split('} else {')[0]).toMatch(/setFeatures\(\[\]\)/)
    expect(changeBody.split('} else {')[1]).toMatch(/setBoardLoading\(false\)/)
  })
  it('#4 a truncated remote worktree shows a visible note', () => {
    expect(src).toMatch(/r\.id === selectedWorktree && r\.truncated/)
    expect(src).toMatch(/truncated list/)
  })
  it('#7 the banner uses the server reason for remote failures', () => {
    expect(src).toMatch(/body\.error === 'string'/)
  })
})
