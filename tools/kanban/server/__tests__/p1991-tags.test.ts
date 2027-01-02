import { describe, expect, it } from 'vitest'
import matter from 'gray-matter'
import { tagList } from '../tags'

describe('P1991 tagList', () => {
  it('gives text for what YAML reads as a number, a date or a boolean, and leaves out the rest', () => {
    const { data } = matter('---\ntags: [letters, 409, 2026-01-02, true, null, "", {a: 1}]\n---\n')
    expect(typeof data.tags[1]).toBe('number') // the crash: P771 has exactly this
    expect(tagList(data.tags)).toEqual(['letters', '409', '2026-01-02', 'true'])
  })
  it('anything but a list is no tags', () => {
    for (const bad of [undefined, null, 'letters', 7]) expect(tagList(bad)).toEqual([])
  })
})
