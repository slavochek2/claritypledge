// P1860: the Day page shows only what needs the founder. Synthetic data only (scripts/day-seed.ts).

import { expect, test, type Locator, type Page } from '@playwright/test'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { DAY_E2E_DIR } from '../playwright.day.config'
import { seedDay, type Variant } from '../scripts/day-seed'
import { allIssues, founderCards, isAgentWork, agentRows, type DayReport, type DayView, type IssueView } from '../src/lib/day'

interface Body {
  report: DayReport
  view: DayView
}
const DECISIONS = join(DAY_E2E_DIR, 'decisions.jsonl')
const lines = () => (existsSync(DECISIONS) ? readFileSync(DECISIONS, 'utf-8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

/** Patch what the page reads for a run (the server's real answer, edited). */
async function patchRun(page: Page, edit: (b: Body) => void) {
  await page.route('**/api/day/runs/*', async (route) => {
    const res = await route.fetch()
    const body = await res.json()
    edit(body)
    await route.fulfill({ response: res, json: body })
  })
}
async function openDay(page: Page, variant: Variant = 'default') {
  seedDay(DAY_E2E_DIR, variant)
  await page.goto('/')
  await page.locator('button').filter({ hasText: /^\W*Day$/u }).first().click()
  await expect(page.locator('.day-root')).toBeVisible()
  await expect(page.locator('[data-card-list]')).toBeVisible()
}
const bar = (page: Page) => page.locator('[data-bottom-bar]')
const next = (page: Page) => bar(page).getByRole('button', { name: /^Next/ })
const agentCard = (page: Page) => page.locator('[data-agent-card]')
const openAgent = async (page: Page) => {
  await page.locator('[data-list-agent]').click()
  await expect(agentCard(page)).toBeVisible()
}
const row = (page: Page, fp: string) => page.locator(`[data-agent-row="${fp}"]`)
const serverView = async (page: Page): Promise<Body> => {
  const id = (await (await page.request.get('/api/day')).json()).runs[0].id
  return (await page.request.get(`/api/day/runs/${id}`)).json()
}
/** keep two founder cards and three agent rows */
const twoAndThree = (b: Body) => {
  const mine = founderCards(b.view).slice(0, 2)
  const bot = b.view.issues.filter(isAgentWork).slice(0, 3)
  b.view.issues = [...mine, ...bot]
}

test.describe('R1: one card for the agent', () => {
  test('AC1: 2 founder items and 3 agent items are 3 steps, then the statements', async ({ page }) => {
    await patchRun(page, twoAndThree)
    await openDay(page)
    const statements = await page.locator('[data-list-statement]').count()
    const steps = 3 + statements
    await expect(bar(page)).toContainText(`1 of ${steps}`)
    await expect(page.locator('[data-list-card]')).toHaveCount(2)
    for (const what of ['founder', 'founder', 'agent', 'statement']) {
      await expect(agentCard(page)).toHaveCount(what === 'agent' ? 1 : 0)
      await expect(page.locator('[data-issue]')).toHaveCount(what === 'founder' ? 1 : 0)
      await expect(page.locator('[data-statement]')).toHaveCount(what === 'statement' ? 1 : 0)
      if (what !== 'statement') await next(page).click()
    }
    expect(lines()).toEqual([])
  })

  test('AC2: a note and a Park on a row write one line each; what goes out is the untouched rows and the note', async ({ page }) => {
    await openDay(page)
    await openAgent(page)
    const rows = agentRows((await serverView(page)).view)
    expect(rows.length).toBeGreaterThan(2)
    const [noted, parked, untouched] = rows
    await row(page, noted.fp).getByRole('button', { name: /^Add a note/ }).click()
    const box = row(page, noted.fp).getByRole('textbox')
    await expect(box).toBeFocused()
    await box.fill('Only the staging one.')
    await row(page, parked.fp).getByRole('button', { name: /^Park/ }).click()
    await expect(row(page, parked.fp)).toHaveAttribute('data-agent-state', 'parked')
    await expect(row(page, noted.fp)).toHaveAttribute('data-agent-state', 'noted')
    await expect.poll(() => lines().length).toBe(2)
    expect(lines().find((l) => l.target === noted.fp)).toMatchObject({ kind: 'option', option_id: 'own', text: 'Only the staging one.' })
    expect(lines().find((l) => l.target === parked.fp)).toMatchObject({ kind: 'option', option_id: 'park' })
    const { prompt } = await (await page.request.get('/api/day/prompt')).json()
    expect(prompt).toContain('My note: Only the staging one.')
    expect(prompt).toContain(noted.title)
    expect(prompt).toContain(untouched.title)
    expect(prompt).not.toContain(parked.title)
    // both can be taken back where they were done
    await row(page, parked.fp).getByRole('button', { name: /^Undo park/ }).click()
    await expect(row(page, parked.fp)).toHaveAttribute('data-agent-state', 'agent')
    await expect(box).toHaveValue('Only the staging one.')
    await page.reload()
    await page.locator('button').filter({ hasText: /^\W*Day$/u }).first().click()
    await openAgent(page)
    await expect(row(page, noted.fp).locator('[data-agent-note]')).toHaveText('Your note: Only the staging one.')
  })

  test('AC2: the note box stays usable after its note is emptied, or its park undone: what is typed next is saved', async ({ page }) => {
    await openDay(page)
    await openAgent(page)
    const r = agentRows((await serverView(page)).view)[0]
    const last = () => lines().filter((l) => l.target === r.fp).pop()
    await row(page, r.fp).getByRole('button', { name: /^Add a note/ }).click()
    const box = row(page, r.fp).getByRole('textbox')
    await box.fill('First.')
    await box.blur()
    await expect.poll(() => last()?.text).toBe('First.')
    await box.fill('')
    await box.blur()
    await expect.poll(() => last()?.remove).toBe(true)
    await box.fill('Second.')
    await box.blur()
    await expect.poll(() => last()?.text).toBe('Second.')
    await row(page, r.fp).getByRole('button', { name: /^Park/ }).click()
    await expect.poll(() => last()?.option_id).toBe('park')
    // the undo takes back the park, not the note
    await row(page, r.fp).getByRole('button', { name: /^Undo park/ }).click()
    await expect.poll(() => last()?.text).toBe('Second.')
    await expect(box).toHaveValue('Second.')
    await box.fill('Third.')
    await box.blur()
    await expect.poll(() => last()?.text).toBe('Third.')
    await expect(row(page, r.fp)).toHaveAttribute('data-agent-state', 'noted')
  })

  test('AC2: a note saved before the page was opened survives Park and Undo', async ({ page }) => {
    await openDay(page)
    await openAgent(page)
    const r = agentRows((await serverView(page)).view)[0]
    const last = () => lines().filter((l) => l.target === r.fp).pop()
    await row(page, r.fp).getByRole('button', { name: /^Add a note/ }).click()
    await row(page, r.fp).getByRole('textbox').fill('Keep me.')
    await row(page, r.fp).getByRole('textbox').blur()
    await expect.poll(() => last()?.text).toBe('Keep me.')
    await page.reload()
    await page.locator('button').filter({ hasText: /^\W*Day$/u }).first().click()
    await openAgent(page)
    await row(page, r.fp).getByRole('button', { name: /^Park/ }).click()
    await expect.poll(() => last()?.option_id).toBe('park')
    await row(page, r.fp).getByRole('button', { name: /^Undo park/ }).click()
    await expect.poll(() => last()?.text).toBe('Keep me.')
    await expect(row(page, r.fp)).toContainText('Keep me.')
  })

  test('AC2: a note emptied while it is still being saved is not sent', async ({ page }) => {
    let prompt = ''
    await page.route('**/api/day/start', async (r) => {
      prompt = (await (await page.request.get('/api/day/prompt')).json()).prompt
      await r.fulfill({ status: 502, json: { error: 'No terminal in tests' } })
    })
    await page.route('**/api/day/decisions', async (r) => {
      if ((r.request().postData() ?? '').includes('Not this')) await new Promise((ok) => setTimeout(ok, 1500))
      return r.continue()
    })
    await openDay(page)
    await openAgent(page)
    const r = agentRows((await serverView(page)).view)[0]
    await row(page, r.fp).getByRole('button', { name: /^Add a note/ }).click()
    const box = row(page, r.fp).getByRole('textbox')
    await box.fill('Not this')
    await box.blur()
    await box.fill('')
    await page.getByRole('button', { name: /^Start fixing$/ }).click()
    await expect.poll(() => prompt).toContain(r.title)
    expect(prompt).not.toContain('Not this')
  })

  test('AC3: every fault of the report is on the page exactly once, with all six homes in use', async ({ page }) => {
    let all: string[] = []
    await patchRun(page, (b) => {
      const v = b.view
      const bots = v.issues.filter(isAgentWork)
      const take = (n: number): IssueView => {
        const i = bots[n]
        v.issues.splice(v.issues.indexOf(i), 1)
        return i
      }
      const known = take(0)
      known.loop = { evaluated: { hidden: true, at: '2026-10-01T09:00:00.000Z', verdict: 'accepted', cause: 'an old key', expires: '2026-12-01' } } as IssueView['loop']
      v.evaluated.push(known)
      v.waiting.push(take(1))
      v.owned.push(take(2))
      if (!v.parked.length) {
        const p = founderCards(v)[0]
        v.issues.splice(v.issues.indexOf(p), 1)
        v.parked.push({ ...p, parked: { at: '2026-10-03T06:00:00Z' } } as DayView['parked'][number])
      }
      all = [...v.issues, ...v.evaluated, ...v.waiting, ...v.owned, ...v.parked].map((i) => i.fp)
      // the server's own set is the report's; synthetic check cards come on top
      for (const i of allIssues(b.report)) if (!all.includes(i.fp)) throw new Error(`the view lost ${i.fp}`)
    })
    await openDay(page)
    const seen: string[] = []
    const founder = await page.locator('[data-list-card]').evaluateAll((e) => e.map((x) => x.getAttribute('data-list-card') as string))
    seen.push(...founder)
    await openAgent(page)
    seen.push(...(await page.locator('[data-agent-row]').evaluateAll((e) => e.map((x) => x.getAttribute('data-agent-row') as string))))
    for (const fold of ['known', 'waiting', 'owned']) {
      await page.locator(`[data-agent-fold="${fold}"] > button`).click()
      await expect(page.locator(`[data-agent-fold="${fold}"] [data-fold-row]`)).toHaveCount(1)
    }
    seen.push(...(await page.locator('[data-fold-row]').evaluateAll((e) => e.map((x) => x.getAttribute('data-fold-row') as string))))
    await page.locator('[data-list-parked]').click()
    const parked = page.locator('[data-parked]')
    await expect(parked.first()).toBeVisible()
    seen.push(...(await parked.evaluateAll((e) => e.map((x) => x.getAttribute('data-parked') as string))))
    expect(new Set(seen).size, 'nothing twice').toBe(seen.length)
    expect([...seen].sort()).toEqual([...all].sort())
  })

  test('AC4: rows of one cause sit under one heading; founder cards of one cause stay separate, adjacent steps', async ({ page }) => {
    const causes: { bot: string[]; mine: string[] } = { bot: [], mine: [] }
    await patchRun(page, (b) => {
      const bots = b.view.issues.filter(isAgentWork).slice(0, 2)
      for (const i of bots) i.cause = 'key:shared-cap'
      const mine = founderCards(b.view).slice(0, 2)
      for (const i of mine) i.cause = 'one-decision'
      causes.bot = bots.map((i) => i.fp)
      causes.mine = mine.map((i) => i.fp)
    })
    await openDay(page)
    const listed = await page.locator('[data-list-card]').evaluateAll((e) => e.map((x) => x.getAttribute('data-list-card') as string))
    expect(Math.abs(listed.indexOf(causes.mine[0]) - listed.indexOf(causes.mine[1]))).toBe(1)
    await openAgent(page)
    const group = page.locator('[data-agent-group]').filter({ hasText: 'Same cause: shared cap' })
    await expect(group).toHaveCount(1)
    await expect(group.locator('[data-agent-row]')).toHaveCount(2)
  })

  test('an earlier run shows the agent card without buttons', async ({ page }) => {
    await openDay(page)
    await page.getByRole('button', { name: 'Previous run' }).click()
    await expect(page.locator('[data-bottom-bar] .d-ro')).toBeVisible()
    await openAgent(page)
    await expect(agentCard(page).getByRole('button', { name: /^(Add a note|Park|Undo)/ })).toHaveCount(0)
  })
})

test.describe('R5: an answered item leaves the list', () => {
  test('AC10: answered rows fold into one line; Accept & next skips over them and over the agent card', async ({ page }) => {
    await patchRun(page, twoAndThree)
    await openDay(page)
    const rows = page.locator('[data-list-card]')
    const [a, b] = await rows.evaluateAll((e) => e.map((x) => x.getAttribute('data-list-card') as string))
    const accept = bar(page).locator('[data-accept]')
    await accept.click()
    await expect(page.locator(`[data-issue="${b}"]`)).toBeVisible()
    await expect(page.locator(`[data-list-card="${a}"]`)).toHaveCount(0)
    const fold = page.locator('[data-list-answered="cards"]')
    await expect(fold).toContainText('✓ 1 answered')
    await fold.click()
    await expect(page.locator(`[data-list-card="${a}"]`)).toBeVisible()
    await fold.click()
    // over the agent card, to the first unanswered statement
    await accept.click()
    await expect(page.locator('[data-statement]')).toBeVisible()
    await expect(agentCard(page)).toHaveCount(0)
    await expect(fold).toContainText('✓ 2 answered')
  })
})

test.describe('R6: the bottom bar, and stories that save themselves', () => {
  const story = (page: Page) => page.locator('.d-cpcard').getByRole('textbox', { name: 'Your story' })
  const openStory = async (page: Page, k = 0) => {
    await page.locator('[data-list-statement]').nth(k).click()
    const add = page.locator('.d-cpcard').getByRole('button', { name: 'Add a story for this point' })
    await expect(page.locator('[data-statement]')).toBeVisible()
    if (await add.isVisible()) await add.click()
    await expect(story(page)).toBeVisible()
  }
  const stories = () => lines().filter((l) => l.kind === 'reflection')

  test('AC11: no counters in the bar on any step; no bar on Stats and Analytics', async ({ page }) => {
    await openDay(page)
    const words = /\bstill\b|\brated\b|\bunsaved\b|\bmove\b/i
    await expect(bar(page)).not.toContainText(words)
    await openAgent(page)
    await expect(bar(page)).not.toContainText(words)
    await openStory(page)
    await story(page).fill('A story being typed')
    await expect(bar(page)).not.toContainText(words)
    for (const tab of ['Stats', 'Analytics']) {
      await page.locator('.d-tabs').getByRole('tab', { name: tab, exact: true }).click()
      await expect(bar(page)).toHaveCount(0)
    }
    await page.locator('.d-tabs').getByRole('tab', { name: 'Daily report', exact: true }).click()
    await expect(bar(page)).toBeVisible()
  })

  test('AC12: a typed story is saved without Accept, and text typed during a slow save is kept and saved', async ({ page }) => {
    let hold: (() => void) | undefined
    let held = 0
    await page.route('**/api/day/decisions', async (r) => {
      if (held++ === 0) await new Promise<void>((ok) => (hold = ok))
      await r.continue()
    })
    await openDay(page)
    await openStory(page)
    await story(page).fill('First half')
    await expect.poll(() => held).toBe(1)
    await story(page).fill('First half, second half')
    hold?.()
    await expect.poll(() => stories().map((l) => l.story)).toEqual(['First half', 'First half, second half'])
    await expect(story(page)).toHaveValue('First half, second half')
    await expect(page.locator('[data-story-unsaved]')).toHaveCount(0)
  })

  test('AC12: text typed during a save survives when the page cannot be read after it', async ({ page }) => {
    await openDay(page)
    await openStory(page)
    const id = await page.locator('[data-list-statement]').first().getAttribute('data-list-statement')
    let down = false
    await page.route('**/api/day/runs/**', (r) => (down ? r.fulfill({ status: 500, json: { error: 'down' } }) : r.continue()))
    await page.route('**/api/day/decisions', async (r) => {
      if (down) return r.fulfill({ status: 500, json: { error: 'down' } })
      await new Promise((ok) => setTimeout(ok, 1200))
      down = true
      return r.continue()
    })
    await story(page).fill('First half.')
    await page.waitForRequest('**/api/day/decisions')
    await story(page).fill('First half. Second half.')
    await expect(page.locator('.d-cpcard')).toContainText('Not saved', { timeout: 10_000 })
    expect(stories().map((l) => l.story)).toEqual(['First half.'])
    down = false
    await page.reload()
    await page.locator('button').filter({ hasText: /^\W*Day$/u }).first().click()
    await page.getByRole('button', { name: /\d answered/ }).click()
    await page.locator(`[data-list-statement="${id}"]`).click()
    await expect(page.locator('.d-cpcard')).toContainText('Second half.')
    await expect.poll(() => stories().pop()?.story).toBe('First half. Second half.')
  })

  test('AC12: the same, when the story was changed and changed back while the page could not be read', async ({ page }) => {
    await openDay(page)
    await openStory(page)
    const id = await page.locator('[data-list-statement]').first().getAttribute('data-list-statement')
    const saved = () => stories().map((l) => l.story)
    await story(page).fill('One.')
    await expect.poll(saved).toEqual(['One.'])
    await expect(page.locator('[data-story-unsaved]')).toHaveCount(0)
    let reads = true
    let writes = true
    let slow = false
    await page.route('**/api/day/runs/**', (r) => (reads ? r.continue() : r.fulfill({ status: 500, json: { error: 'down' } })))
    await page.route('**/api/day/decisions', async (r) => {
      if (!writes) return r.fulfill({ status: 500, json: { error: 'down' } })
      if (slow) {
        await new Promise((ok) => setTimeout(ok, 1200))
        writes = false
      }
      return r.continue()
    })
    reads = false
    await story(page).fill('Two.')
    await expect.poll(saved).toEqual(['One.', 'Two.'])
    slow = true
    const third = page.waitForRequest('**/api/day/decisions')
    await story(page).fill('One.')
    await third
    await story(page).fill('One. Three.')
    await expect(page.locator('.d-cpcard')).toContainText('Not saved', { timeout: 10_000 })
    expect(saved()).toEqual(['One.', 'Two.', 'One.'])
    reads = writes = true
    slow = false
    await page.reload()
    await page.locator('button').filter({ hasText: /^\W*Day$/u }).first().click()
    await page.getByRole('button', { name: /\d answered/ }).click()
    await page.locator(`[data-list-statement="${id}"]`).click()
    await expect(page.locator('.d-cpcard')).toContainText('Three.')
    await expect.poll(() => saved().pop()).toBe('One. Three.')
  })

  test('AC12: leaving the statement saves at once; an emptied story is deleted only when you leave', async ({ page }) => {
    await openDay(page)
    await openStory(page)
    await story(page).fill('A short story')
    await next(page).click()
    await expect.poll(() => stories().length, { timeout: 900 }).toBe(1)
    await page.locator('[data-list-answered="stories"]').click()
    await page.locator('[data-list-statement="c1"]').click()
    await expect(story(page)).toHaveValue('A short story')
    await story(page).fill('')
    await page.waitForTimeout(1500)
    expect(stories()).toHaveLength(1)
    await next(page).click()
    await expect.poll(() => stories().at(-1)?.remove).toBe(true)
  })

  test('AC12: Start fixing pressed right after typing sends the story', async ({ page }) => {
    let savedAtStart: string[] = []
    await page.route('**/api/day/start', async (r) => {
      savedAtStart = stories().map((l) => l.story)
      await r.fulfill({ status: 502, json: { error: 'No terminal in tests' } })
    })
    await openDay(page)
    await openStory(page)
    await story(page).fill('Typed a moment ago')
    await page.getByRole('button', { name: /^Start fixing$/ }).click()
    await expect.poll(() => savedAtStart).toEqual(['Typed a moment ago'])
  })

  test('AC2: a Park that could not be saved stops the launch, also when a story saved after it', async ({ page }) => {
    let started = 0
    await page.route('**/api/day/start', (r) => {
      started++
      return r.fulfill({ status: 502, json: {} })
    })
    await page.route('**/api/day/decisions', async (r) => {
      if (!(r.request().postData() ?? '').includes('"park"')) return r.continue()
      await new Promise((ok) => setTimeout(ok, 1500))
      return r.fulfill({ status: 500, json: { error: 'Failed to record decisions' } })
    })
    await openDay(page)
    await openAgent(page)
    const [parked] = agentRows((await serverView(page)).view)
    await row(page, parked.fp).getByRole('button', { name: /^Park/ }).click()
    await openStory(page)
    await story(page).fill('Typed after the park')
    await page.getByRole('button', { name: /^Start fixing$/ }).click()
    await expect.poll(() => stories().map((l) => l.story)).toEqual(['Typed after the park'])
    await expect(page.getByRole('button', { name: /^Start fixing$/ })).toBeEnabled()
    await page.waitForTimeout(500)
    expect(started).toBe(0)
  })

  test('AC2: while Start fixing prepares the launch nothing can be parked, answered or typed', async ({ page }) => {
    let started = 0
    await page.route('**/api/day/start', (r) => {
      started++
      return r.fulfill({ status: 502, json: {} })
    })
    await openDay(page)
    const { view } = await serverView(page)
    const [mine] = founderCards(view)
    await openAgent(page)
    const [first, second] = agentRows(view)
    const at = async (b: Locator) => {
      const box = await b.boundingBox()
      if (!box) throw new Error('not on screen')
      return [box.x + box.width / 2, box.y + box.height / 2] as const
    }
    const park = await at(row(page, first.fp).getByRole('button', { name: /^Park/ }))
    const note = await at(row(page, second.fp).getByRole('button', { name: /Add a note/ }))
    let release: (() => void) | undefined
    let held = false
    await page.route('**/api/day/runs/**', async (r) => {
      if (held) return r.continue()
      held = true
      await new Promise<void>((ok) => (release = ok))
      return r.continue()
    })
    await page.getByRole('button', { name: /^Start fixing$/ }).click()
    await expect.poll(() => held).toBe(true)
    await page.mouse.click(...park)
    await page.mouse.click(...note)
    await page.keyboard.type('typed too late')
    await bar(page).getByRole('button', { name: /^Previous/ }).click() // paging writes nothing, so it still works
    await page.keyboard.press('2')
    await page.waitForTimeout(300)
    expect(lines().filter((l) => l.kind === 'option')).toEqual([])
    release?.()
    await expect.poll(() => started).toBe(1)
    const last = (fp: string) => lines().filter((l) => l.target === fp).pop()
    expect(last(first.fp)?.option_id).toBe('agent')
    expect(last(second.fp)).toMatchObject({ option_id: 'agent' })
    expect(lines().filter((l) => l.target === mine.fp && l.option_id === mine.options[1].id)).toEqual([])
    // and afterwards it can be parked again
    await openAgent(page)
    await row(page, first.fp).getByRole('button', { name: /^Park/ }).click()
    await expect.poll(() => last(first.fp)?.option_id).toBe('park')
  })

  test('AC12: a story that cannot be saved stops the launch, says so, and keeps its text', async ({ page }) => {
    let started = 0
    await page.route('**/api/day/start', (r) => {
      started++
      return r.fulfill({ status: 502, json: {} })
    })
    await page.route('**/api/day/decisions', (r) => r.fulfill({ status: 500, json: { error: 'Failed to record decisions' } }))
    await openDay(page)
    await openStory(page)
    await story(page).fill('This one will not save')
    await page.getByRole('button', { name: /^Start fixing$/ }).click()
    await expect(page.locator('.d-cpcard')).toContainText('Not saved')
    await page.waitForTimeout(500)
    expect(started).toBe(0)
    await expect(story(page)).toHaveValue('This one will not save')
  })
})

test.describe('R7: the bottom list is what worked', () => {
  test('AC13: passing and skipped checks only; broken connections, their Fix and what they block stand above the queue', async ({ page }) => {
    await openDay(page)
    const { view } = await serverView(page)
    const failing = view.checks.filter((c) => c.status !== 'ok' && c.status !== 'skipped')
    expect(failing.length).toBeGreaterThan(0)
    const top = page.locator('[data-no-card-box]')
    const broken = view.connections.filter((c) => c.state !== 'ok')
    await expect(top.getByRole('button', { name: /^Fix/ }).or(top.getByRole('link', { name: /^Fix/ }))).toHaveCount(broken.length)
    const topY = (await top.boundingBox())?.y ?? 0
    expect(topY).toBeLessThan((await page.locator('[data-card-list]').boundingBox())?.y ?? 0)
    const list = page.locator('[data-checklist]')
    if (!(await list.count())) await page.getByRole('button', { name: /checks worked/ }).click()
    await expect(list).toBeVisible()
    for (const c of failing) await expect(list.getByText(c.label, { exact: true }), c.id).toHaveCount(0)
    const passing = view.checks.filter((c) => c.status === 'ok')
    for (const c of passing) await expect(list.getByText(c.label, { exact: true }), c.id).toHaveCount(1)
  })

  test('AC13: at phone width the broken connections are one line that opens, so the open card stays on the first screen', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await openDay(page)
    await page.locator('button[title="Collapse sidebar"]').click()
    const top = page.locator('[data-no-card-box]')
    const toggle = top.getByRole('button', { name: /Not working:/ })
    await expect(toggle).toContainText('Beeper')
    const fix = top.getByRole('button', { name: /^Fix/ }).or(top.getByRole('link', { name: /^Fix/ })).first()
    await expect(fix).toBeHidden()
    await expect(page.locator('article.d-focus h2')).toBeInViewport({ ratio: 1 })
    await toggle.click()
    await expect(fix).toBeVisible()
  })

  test('AC13: a failing check nothing carries is named above the queue', async ({ page }) => {
    let lost = ''
    await patchRun(page, (b) => {
      const i = b.view.issues.find((x) => isAgentWork(x) && x.check && !b.view.checks.find((c) => c.id === x.check)?.covered_by) as IssueView
      b.view.issues = b.view.issues.filter((x) => x.check !== i.check)
      lost = b.view.checks.find((c) => c.id === i.check)?.label ?? ''
    })
    await openDay(page)
    await expect(page.locator('[data-no-card-box]')).toContainText(lost)
  })
})
