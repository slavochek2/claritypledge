// P1759 round 2 #3: remote cards are not draggable anywhere (board card, focus row) and the drop handler
// refuses them.
import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DndContext } from '@dnd-kit/core'
import { SortableContext } from '@dnd-kit/sortable'
import { readFileSync } from 'fs'
import { join } from 'path'
import { isDraggableFeature } from '../../src/lib/readOnly'
import type { Feature } from '../../src/lib/types'

const base = (over: Partial<Feature>): Feature =>
  ({ id: 'p1', path: 'x', title: 'T', status: 'week', tags: [], rank: 1, ...over }) as Feature

const render = (el: unknown, ids: string[]) =>
  renderToStaticMarkup(
    createElement(DndContext, null, createElement(SortableContext as never, { items: ids } as never, el as never))
  )

describe('isDraggableFeature', () => {
  it('is false for remote and private cards, true for ordinary ones', () => {
    expect(isDraggableFeature(base({ remoteReadOnly: true }))).toBe(false)
    expect(isDraggableFeature(base({ private: true }))).toBe(false)
    expect(isDraggableFeature(base({}))).toBe(true)
  })
})

describe('rendered cards carry the dnd-kit disabled flag', () => {
  it('board Card: remote is aria-disabled, local is not', async () => {
    const { Card } = await import('../../src/components/Card')
    const remote = render(createElement(Card, { feature: base({ remoteReadOnly: true }) }), ['p1'])
    const local = render(createElement(Card, { feature: base({}) }), ['p1'])
    expect(remote).toContain('aria-disabled="true"')
    expect(local).toContain('aria-disabled="false"')
  })

  it('FocusPage rows: remote rows are aria-disabled, local rows are not', async () => {
    const { FocusPage } = await import('../../src/components/FocusPage')
    const mk = (f: Feature) =>
      render(createElement(FocusPage, { features: [f], onFeatureUpdate: () => {}, dropIndicator: null } as never), [f.id])
    expect(mk(base({ remoteReadOnly: true }))).toContain('aria-disabled="true"')
    expect(mk(base({}))).toContain('aria-disabled="false"')
  })
})

describe('the drop handler refuses read-only cards', () => {
  it('App.tsx handleDragEnd returns early through isDraggableFeature, before any PATCH', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf-8')
    const start = src.indexOf('const handleDragEnd = async')
    const firstPatch = src.indexOf("method: 'PATCH'", start)
    const guard = src.indexOf('isDraggableFeature(', start)
    expect(start).toBeGreaterThan(-1)
    expect(guard).toBeGreaterThan(start)
    expect(guard).toBeLessThan(firstPatch)
  })
})
