// P1991: the page's own record of questions to the assistant.
import { describe, expect, it } from 'vitest'
import { parseView, type AssistantEntry } from '../../../lib/replies'
import { fakeView } from '../../../../server/__tests__/fixtures/p1873/fake-view.mjs'
import { askMark, askSeen, giveBack, settleAsks, takeBack, withAnswer, withAsk, type Ask } from '../util'

const K = 'test-campaign/1000'
const ask = (phase: Ask['phase'], seen?: boolean): Ask => ({ phase, question: 'Q', had: 0, seen })

describe('P1991 asks', () => {
  it('looking at a person clears an answer, keeps a failure without its mark, and leaves a running question alone', () => {
    const asks = (a: Ask) => withAsk(new Map(), K, a)
    expect(askSeen(asks(ask('answered')), K).has(K)).toBe(false)
    const failed = askSeen(asks(ask('failed')), K).get(K)
    expect(failed).toMatchObject({ phase: 'failed', seen: true })
    expect(askMark(failed)).toBeNull()
    const running = asks(ask('running'))
    expect(askSeen(running, K)).toBe(running)
    expect(askMark(running.get(K))).toBe('Assistant is thinking')
  })

  it('a read that brings the answer settles a running or failed question; an older answer does not', () => {
    const view = parseView(fakeView(true))
    if (!view) throw new Error('bad fixture')
    const read = withAnswer(view, 'test-campaign', '1000', [{ who: 'me', text: 'Q', at: 'a' }, { who: 'ai', text: 'A', at: 'b' }])
    for (const phase of ['running', 'failed'] as const) {
      expect(settleAsks(withAsk(new Map(), K, ask(phase)), view).get(K)?.phase).toBe(phase)
      expect(settleAsks(withAsk(new Map(), K, ask(phase)), read).get(K)?.phase).toBe('answered')
      // the same words asked before: those two entries were there already
      expect(settleAsks(withAsk(new Map(), K, { ...ask(phase), had: 2 }), read).get(K)?.phase).toBe(phase)
    }
  })

  it('a failed question goes back to the box without losing what was typed since', () => {
    expect(giveBack('Q', '')).toBe('Q')
    expect(giveBack('Q', 'next')).toBe('Q\nnext')
    // and out again when its answer comes after all; a changed question is the founder's own text
    expect(takeBack('Q', 'Q')).toBe('')
    expect(takeBack('Q', 'Q\nnext')).toBe('next')
    expect(takeBack('Q', 'Q, shorter')).toBe('Q, shorter')
  })

  it('an answer goes to its own person, and one the view already has is not added again', () => {
    const view = parseView(fakeView(true))
    if (!view) throw new Error('bad fixture')
    const entries: AssistantEntry[] = [
      { who: 'me', text: 'Q', at: '2026-12-01T10:00:00Z' },
      { who: 'ai', text: 'A', draft: '', at: '2026-12-01T10:00:01Z' },
    ]
    const once = withAnswer(view, 'test-campaign', '1000', entries)
    expect(once.campaigns[0].leads[0].assistant).toHaveLength(2)
    expect(once.campaigns[0].leads[1].assistant).toHaveLength(0)
    expect(withAnswer(once, 'test-campaign', '1000', entries).campaigns[0].leads[0].assistant).toHaveLength(2)
    expect(view.campaigns[0].leads[0].assistant).toHaveLength(0) // not mutated
  })
})
