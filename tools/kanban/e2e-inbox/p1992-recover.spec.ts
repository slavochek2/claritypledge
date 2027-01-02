// P1992: the page says which part is not working, and Send comes back by itself. Invented people only.

import { expect, test, type Page } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { INBOX_E2E_DIR } from '../playwright.inbox.config'
import { fakeView } from '../server/__tests__/fixtures/p1873/fake-view.mjs'

const RUNS = join(INBOX_E2E_DIR, 'runs.jsonl')
const beeper = (state: string) => writeFileSync(join(INBOX_E2E_DIR, 'beeper'), state)
const verbs = (verb: string) =>
  (existsSync(RUNS) ? readFileSync(RUNS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { verb: string }) : []).filter((r) => r.verb === verb)
const chat = (page: Page) => page.getByRole('region', { name: 'Chat' })
const send = (page: Page) => chat(page).getByRole('button', { name: 'Send', exact: true })
const draft = (page: Page) => page.getByRole('textbox', { name: 'Draft' })

type Raw = ReturnType<typeof fakeView> & { sources?: unknown }
async function openInbox(page: Page, sources: Record<string, string> | null, seed: (raw: Raw) => void = () => {}) {
  mkdirSync(INBOX_E2E_DIR, { recursive: true })
  rmSync(RUNS, { force: true })
  const raw: Raw = fakeView(sources?.beeper === 'ok')
  if (sources) raw.sources = sources
  seed(raw)
  writeFileSync(join(INBOX_E2E_DIR, 'view.json'), JSON.stringify(raw))
  await page.addInitScript(() => {
    localStorage.setItem('kanban-page', 'replies')
    localStorage.setItem('kanban-replies-view', 'list')
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible()
}
const failed = (raw: Raw) => Object.assign(raw.campaigns[0], { failure: 'Beeper: x', stale: true })
test.afterEach(() => rmSync(join(INBOX_E2E_DIR, 'beeper'), { force: true }))

test('Beeper closed, then connecting, then ready: the words follow and Send comes back without a click', async ({ page }) => {
  test.setTimeout(45_000) // three looks, 5 s apart, and then a wait to see that no more follow
  mkdirSync(INBOX_E2E_DIR, { recursive: true })
  beeper('not-open')
  await openInbox(page, { beeper: 'not-open', linked_helper: 'ok' }, failed)
  await expect(chat(page)).toContainText('Beeper is not open. Open it, and sending comes back by itself.')
  await expect(page.locator('.rp-head')).toContainText('Last check failed: Beeper is not open.')
  await draft(page).fill('Typed while waiting')
  await expect(send(page)).toBeDisabled()
  beeper('connecting')
  await expect(chat(page)).toContainText('Beeper is still connecting.', { timeout: 8000 })
  await expect(send(page)).toBeDisabled()
  beeper('ok')
  await expect(send(page)).toBeEnabled({ timeout: 15_000 })
  await expect(draft(page)).toHaveValue('Typed while waiting')
  await expect(page.locator('.rp-head')).not.toContainText('Last check failed')
  // ready: the page stops asking, and nothing went out or was checked by all this
  const asked = verbs('beeper-check').length
  await page.waitForTimeout(6000)
  expect(verbs('beeper-check')).toHaveLength(asked)
  expect([verbs('send'), verbs('fetch')]).toEqual([[], []])
})

test('opened after Beeper came back: Send is on at once, and someone held for another reason stays held', async ({ page }) => {
  await openInbox(page, { beeper: 'not-open', linked_helper: 'ok' }, (raw) => {
    failed(raw)
    Object.assign(raw.campaigns[0].leads[0], { draft: 'Hi' })
    Object.assign(raw.campaigns[0].leads[1], { draft: 'Hi', send_hold: 'already-answered' })
  })
  await expect(send(page)).toBeEnabled({ timeout: 4000 })
  await page.getByRole('navigation', { name: 'People' }).getByRole('button', { name: /Bo Example/ }).click()
  await expect(chat(page)).toContainText('You have answered.')
  await expect(send(page)).toBeDisabled()
})

test('the page does not ask when Beeper is ready or unknown, when hidden, or once another page is open', async ({ page }) => {
  for (const sources of [{ beeper: 'ok', linked_helper: 'no-answer' }, null]) {
    await openInbox(page, sources)
    await page.waitForTimeout(1000)
    expect(verbs('beeper-check')).toEqual([])
  }
  beeper('not-open')
  await openInbox(page, { beeper: 'not-open', linked_helper: 'ok' })
  await expect.poll(() => verbs('beeper-check').length).toBeGreaterThan(0)
  const hide = (hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await hide(true)
  await page.waitForTimeout(500)
  let asked = verbs('beeper-check').length
  await page.waitForTimeout(5500)
  expect(verbs('beeper-check')).toHaveLength(asked)
  await hide(false)
  await expect.poll(() => verbs('beeper-check').length).toBeGreaterThan(asked)
  await page.getByRole('button', { name: /Campaigns/ }).click()
  await page.waitForTimeout(500)
  asked = verbs('beeper-check').length
  await page.waitForTimeout(5500)
  expect(verbs('beeper-check')).toHaveLength(asked)
})

test('a send refused because Linked Helper did not answer says so, keeps the text and is not repeated', async ({ page }) => {
  await openInbox(page, { beeper: 'ok', linked_helper: 'ok' }, (raw) => Object.assign(raw.campaigns[0].leads[0], { draft: 'Hi', refuse: 'linked-helper-no-answer' }))
  await send(page).click()
  await expect(chat(page)).toContainText('Linked Helper did not answer. Nothing was sent. Try again in a minute.')
  await expect(draft(page)).toHaveValue('Hi')
  await expect(send(page)).toBeEnabled()
  await page.waitForTimeout(1500)
  expect(verbs('send')).toHaveLength(1)
})

test('what Beeper brings by itself does not change who is open while the founder types', async ({ page }) => {
  mkdirSync(INBOX_E2E_DIR, { recursive: true })
  beeper('not-open')
  await openInbox(page, { beeper: 'not-open', linked_helper: 'no-answer' }, failed)
  await expect(chat(page)).toContainText('Ada Example')
  await draft(page).pressSequentially('For Ada')
  // someone else writes and now stands above Ada, whom nobody has clicked
  const file = join(INBOX_E2E_DIR, 'view.json')
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  Object.assign(raw.campaigns[0].leads[1], { status: 'answer', at: '2026-12-02T09:00:00.000Z' })
  writeFileSync(file, JSON.stringify(raw))
  beeper('ok')
  await expect(page.getByRole('navigation', { name: 'People' })).toContainText('To answer · 2', { timeout: 15_000 })
  await expect(page.getByRole('navigation', { name: 'People' }).getByRole('button').first()).toContainText('Bo Example')
  await expect(chat(page)).toContainText('Ada Example')
  await expect(draft(page)).toHaveValue('For Ada')
  // Beeper is back; the other part is still named
  await expect(page.locator('.rp-head')).toContainText('Last check failed: Linked Helper did not answer.')
  await expect(page.locator('.rp-head')).not.toContainText('Beeper')
})

test('a send refused because Beeper was closed: once it is back the words go, and only a click sends', async ({ page }) => {
  mkdirSync(INBOX_E2E_DIR, { recursive: true })
  beeper('not-open')
  await openInbox(page, { beeper: 'ok', linked_helper: 'ok' }, (raw) => Object.assign(raw.campaigns[0].leads[0], { draft: 'Hi', refuse: 'beeper-not-open' }))
  await send(page).click()
  await expect(chat(page)).toContainText('Beeper is not open.')
  await expect(send(page)).toBeDisabled()
  beeper('ok')
  await expect(send(page)).toBeEnabled({ timeout: 15_000 })
  await expect(chat(page)).not.toContainText('Beeper is not open')
  await expect(draft(page)).toHaveValue('Hi')
  expect(verbs('send')).toHaveLength(1)
})

test('a late answer about Beeper does not undo what a check has found since', async ({ page }) => {
  let late = () => {}
  const wait = new Promise<void>((r) => (late = r))
  let asked = 0
  await page.route('**/api/replies/beeper-check', async (route) => {
    asked++
    await wait
    await route.fulfill({ json: { state: 'connecting' } })
  })
  await page.route('**/api/replies/check', async (route) => {
    const raw = { ...fakeView(true), sources: { beeper: 'ok', linked_helper: 'ok' } }
    await route.fulfill({ json: raw })
  })
  await openInbox(page, { beeper: 'not-open', linked_helper: 'ok' }, failed)
  await expect.poll(() => asked).toBe(1)
  await page.getByRole('button', { name: 'Check now' }).click()
  await draft(page).fill('Hi')
  await expect(send(page)).toBeEnabled()
  late()
  await page.waitForTimeout(800)
  await expect(send(page)).toBeEnabled()
  await expect(chat(page)).not.toContainText('Beeper')
  expect(asked).toBe(1)
})

test('a late view after Beeper came back undoes neither a newer check nor a newer draft', async ({ page }) => {
  mkdirSync(INBOX_E2E_DIR, { recursive: true })
  beeper('not-open')
  await openInbox(page, { beeper: 'not-open', linked_helper: 'ok' }, failed)
  await expect(chat(page)).toContainText('Beeper is not open.')
  // the next look finds Beeper ready; the view it then reads is held back, with the old (empty) draft in it
  let deliver = () => {}
  const wait = new Promise<void>((r) => (deliver = r))
  let isHeld = () => {}
  const held = new Promise<void>((r) => (isHeld = r))
  let first = true
  await page.route('**/api/replies', async (route) => {
    const old = await route.fetch()
    if (first) {
      first = false
      isHeld()
      await wait
    }
    await route.fulfill({ response: old })
  })
  beeper('ok')
  await held
  await draft(page).fill('Newer text')
  await expect.poll(() => verbs('draft').length).toBe(1)
  // meanwhile a check finds Beeper closed again
  await page.route('**/api/replies/check', async (route) => {
    const raw = JSON.parse(readFileSync(join(INBOX_E2E_DIR, 'view.json'), 'utf8'))
    await route.fulfill({ json: { ...raw, capabilities: { send: false }, sources: { beeper: 'not-open', linked_helper: 'ok' } } })
  })
  beeper('not-open')
  await page.getByRole('button', { name: 'Check now' }).click()
  await expect(page.getByRole('button', { name: 'Check now' })).toBeEnabled()
  deliver()
  await page.waitForTimeout(600)
  await expect(chat(page)).toContainText('Beeper is not open.')
  await expect(send(page)).toBeDisabled()
  const people = page.getByRole('navigation', { name: 'People' })
  await people.getByRole('button', { name: /Bo Example/ }).click()
  await people.getByRole('button', { name: /Ada Example/ }).click()
  await expect(draft(page)).toHaveValue('Newer text')
})

test('a draft saved while that view was on its way is still there after switching people', async ({ page }) => {
  mkdirSync(INBOX_E2E_DIR, { recursive: true })
  beeper('not-open')
  await openInbox(page, { beeper: 'not-open', linked_helper: 'ok' }, failed)
  await expect(chat(page)).toContainText('Beeper is not open.')
  let deliver = () => {}
  const wait = new Promise<void>((r) => (deliver = r))
  let isHeld = () => {}
  const held = new Promise<void>((r) => (isHeld = r))
  let first = true
  await page.route('**/api/replies', async (route) => {
    const old = await route.fetch()
    if (first) {
      first = false
      isHeld()
      await wait
    }
    await route.fulfill({ response: old })
  })
  beeper('ok')
  await held
  const saved = page.waitForResponse((r) => r.url().endsWith('/draft'))
  await draft(page).fill('Newer text')
  await saved
  deliver()
  await expect(send(page)).toBeEnabled()
  const people = page.getByRole('navigation', { name: 'People' })
  await people.getByRole('button', { name: /Bo Example/ }).click()
  await people.getByRole('button', { name: /Ada Example/ }).click()
  await expect(draft(page)).toHaveValue('Newer text')
})

for (const width of [1440, 768, 375, 320]) {
  test(`${width} px: the longest words fit`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 })
    beeper('connecting')
    await openInbox(page, { beeper: 'connecting', linked_helper: 'no-answer' }, failed)
    const fits = () => page.locator('.rp').evaluate((root) => {
      const wide = [...root.querySelectorAll<HTMLElement>('.rp-stale, .rp-hold, .rp-phone-note')].filter((e) => e.offsetParent && (e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth))
      return { sideways: root.scrollWidth - root.clientWidth, cut: wide.map((e) => e.className) }
    })
    expect(await fits()).toEqual({ sideways: 0, cut: [] })
    await page.screenshot({ path: info.outputPath(`list-${width}.png`) })
    if (width < 1200) {
      await page.getByRole('navigation', { name: 'People' }).getByRole('button', { name: /Ada Example/ }).click()
      await expect(chat(page)).toContainText('Beeper is still connecting.')
      expect(await fits()).toEqual({ sideways: 0, cut: [] })
      await chat(page).locator('.rp-hold').scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath(`chat-${width}.png`) })
    }
  })
}
