// P1880: what only a real browser can show — drag, focus, clipboard, one send per double click, and the
// layout with every person field filled. Invented people only (fake-view.mjs).

import { expect, test, type Page } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { INBOX_E2E_DIR } from '../playwright.inbox.config'
import { fakeView } from '../server/__tests__/fixtures/p1873/fake-view.mjs'

type Raw = ReturnType<typeof fakeView>
const VIEW = join(INBOX_E2E_DIR, 'view.json')
const RUNS = join(INBOX_E2E_DIR, 'runs.jsonl')
const CHAT = 'https://www.linkedin.com/messaging/thread/x/'
const SUGGESTION = { who: 'ai', text: 'They asked about dates.', draft: 'Hello Ada,\n\n14:00 your time works.', at: '2026-12-01T10:00:00Z', suggested: true }
const FULL = {
  chat_url: CHAT,
  location: 'Berlin, Germany',
  timezone: 'Europe/Berlin',
  about: 'Invented person for tests, with a long story to tell. '.repeat(40),
  assistant: [{ who: 'me', text: 'Who is this?', at: '2026-12-01T09:30:00Z' }, SUGGESTION],
}

const verbs = (verb: string) =>
  (existsSync(RUNS) ? readFileSync(RUNS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { verb: string; args: string[]; stdin: string }) : []).filter((r) => r.verb === verb)

/** Seed the command's view and open the Inbox. `first` is merged into the first lead (Ada, "To answer"). */
async function openInbox(page: Page, first: Record<string, unknown> = {}, o: { send?: boolean; mode?: 'list' | 'board' } = {}) {
  mkdirSync(INBOX_E2E_DIR, { recursive: true })
  rmSync(RUNS, { force: true })
  const raw: Raw = fakeView(o.send ?? true)
  Object.assign(raw.campaigns[0].leads[0], first)
  writeFileSync(VIEW, JSON.stringify(raw))
  await page.addInitScript((mode) => {
    localStorage.setItem('kanban-page', 'replies')
    if (!sessionStorage.getItem('seeded')) localStorage.setItem('kanban-replies-view', mode)
    sessionStorage.setItem('seeded', '1')
  }, o.mode ?? 'list')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible()
}

const chat = (page: Page) => page.getByRole('region', { name: 'Chat' })
const person = (page: Page) => page.getByRole('region', { name: 'Person' })
const assistant = (page: Page) => page.getByRole('region', { name: 'Assistant' })
const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true })

test('board: dragging a card changes its status, and the change survives a reload', async ({ page }) => {
  await openInbox(page, {}, { mode: 'board' })
  const card = page.getByRole('button', { name: /Ada Example/ })
  await expect(column(page, 'To answer').getByRole('button', { name: /Ada Example/ })).toBeVisible()
  await expect(page.locator('.rp-board select')).toHaveCount(0)
  // a hand moves in steps; one jump fires no dragover on the column, so nothing is dropped
  await card.hover()
  await page.mouse.down()
  const to = await column(page, 'Meeting').boundingBox()
  if (!to) throw new Error('no Meeting column')
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
  await expect(column(page, 'Meeting')).toHaveAttribute('data-over', 'true')
  await page.mouse.up()
  await expect(column(page, 'Meeting').getByRole('button', { name: /Ada Example/ })).toBeVisible()
  // P1883: status and place in one command
  expect(verbs('move').map((r) => r.args.slice(0, 3))).toEqual([['test-campaign', '1000', 'meeting']])
  await page.reload()
  await expect(column(page, 'Meeting').getByRole('button', { name: /Ada Example/ })).toBeVisible()
})

test('board: Enter opens the person in the list with focus on the status menu', async ({ page }) => {
  await openInbox(page, {}, { mode: 'board' })
  const card = page.getByRole('button', { name: /Bo Example/ })
  await expect(card).toHaveAccessibleDescription('Opens the conversation, where you can change the status')
  await card.focus()
  await page.keyboard.press('Enter')
  const status = chat(page).getByRole('combobox', { name: 'Status' })
  await expect(chat(page).getByText('Bo Example')).toBeVisible()
  await expect(status).toBeFocused()
  // used once: choosing someone in the list leaves focus on the list
  const ada = page.getByRole('navigation', { name: 'People' }).getByRole('button', { name: /Ada Example/ })
  await ada.click()
  await expect(chat(page).getByText('Ada Example')).toBeVisible()
  await expect(chat(page).getByRole('combobox', { name: 'Status' })).not.toBeFocused()
})

test('two fast clicks on Send make one send, and the answer shows only what the command reports', async ({ page }) => {
  await openInbox(page, { chat_url: CHAT })
  // count what the page asks for: the server drops a second send by itself and would hide a page that sent two
  let requests = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/send')) requests++
  })
  // the request waits here until the test has looked at the page
  let release = () => {}
  const looked = new Promise<void>((r) => (release = r))
  await page.route('**/send', async (route) => {
    await looked
    await route.continue()
  })
  await page.getByRole('textbox', { name: 'Draft' }).fill('See you then')
  // both clicks in one task, before the page can redraw
  await chat(page).getByRole('button', { name: 'Send' }).evaluate((b: HTMLButtonElement) => {
    b.click()
    b.click()
  })
  const sending = chat(page).getByRole('button', { name: 'Sending' })
  await expect(sending).toBeDisabled()
  // the page adds nothing to the thread by itself
  await expect(chat(page).locator('.rp-msg', { hasText: 'See you then' })).toHaveCount(0)
  release()
  const answer = chat(page).locator('.rp-msg.me', { hasText: 'See you then' })
  await expect(answer.getByRole('img', { name: 'Sending' })).toBeVisible()
  expect(verbs('send')).toHaveLength(1)
  expect(verbs('send')[0].stdin).toBe('See you then')

  // stuck at "sending": held, with Open chat, through three checks
  for (let i = 1; i <= 3; i++) {
    await page.getByRole('button', { name: 'Check now' }).click()
    await expect.poll(() => verbs('fetch').length).toBe(i)
    await expect(page.getByRole('button', { name: 'Check now' })).toBeEnabled()
    await expect(answer.locator('.rp-tick')).toHaveCount(1)
    await expect(answer.locator('.rp-tick')).toHaveAttribute('data-delivery', 'sending')
  }
  await expect(chat(page).getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
  await expect(chat(page).getByRole('link', { name: 'Open chat' })).toHaveAttribute('href', CHAT)
  expect(verbs('send')).toHaveLength(1)
  expect(requests).toBe(1)
})

test('a send whose re-read fails cannot be sent again, and Send comes back with the next good read', async ({ page }) => {
  await openInbox(page, { chat_url: CHAT })
  const row = (name: RegExp) => page.getByRole('navigation', { name: 'People' }).getByRole('button', { name })
  const draft = page.getByRole('textbox', { name: 'Draft' })
  const send = chat(page).getByRole('button', { name: 'Send', exact: true })
  await draft.fill('See you then')
  await expect.poll(() => verbs('draft').length).toBe(1)
  // the page now holds the saved draft; from here on it cannot read the view
  await page.route('**/api/replies', (route) => route.fulfill({ status: 500, json: {} }))
  await send.click()
  await expect(chat(page)).toContainText('Your last answer is not confirmed')
  await row(/Bo Example/).click()
  await row(/Ada Example/).click()
  await expect(draft).toHaveValue('')
  await expect(send).toBeDisabled()
  expect(verbs('send')).toHaveLength(1)

  // the answer is seen in the chat, and the page can read again
  const view = JSON.parse(readFileSync(VIEW, 'utf8'))
  view.campaigns[0].leads[0].thread.at(-1).delivery = 'confirmed'
  writeFileSync(VIEW, JSON.stringify(view))
  await page.unroute('**/api/replies')
  await page.getByRole('button', { name: 'Check now' }).click()
  await expect(chat(page).getByRole('img', { name: 'Seen in the LinkedIn chat' })).toBeVisible()
  // P1883: the button never leaves its place, so what comes back is that it can be pressed
  await draft.fill('And one more thing')
  await expect(send).toBeEnabled()
})

test('leaving and reopening the person while a send runs never offers the same text again', async ({ page }) => {
  await openInbox(page)
  const row = (name: RegExp) => page.getByRole('navigation', { name: 'People' }).getByRole('button', { name })
  const draft = page.getByRole('textbox', { name: 'Draft' })
  let release = () => {}
  const reopened = new Promise<void>((r) => (release = r))
  await page.route('**/send', async (route) => {
    await reopened
    await route.continue()
  })
  await draft.fill('See you then')
  await expect.poll(() => verbs('draft').length).toBe(1)
  await chat(page).getByRole('button', { name: 'Send' }).click()
  await row(/Bo Example/).click()
  await row(/Ada Example/).click()
  await expect(chat(page).getByRole('button', { name: 'Sending' })).toBeDisabled()
  await expect(draft).toBeDisabled()
  release()
  await expect(chat(page).locator('.rp-msg.me', { hasText: 'See you then' })).toBeVisible()
  await expect(draft).toHaveValue('')
  expect(verbs('send')).toHaveLength(1)
})

test('text typed after an unseen send is kept when the person is reopened', async ({ page }) => {
  await openInbox(page)
  const row = (name: RegExp) => page.getByRole('navigation', { name: 'People' }).getByRole('button', { name })
  const draft = page.getByRole('textbox', { name: 'Draft' })
  await page.route('**/api/replies', (route) => route.fulfill({ status: 500, json: {} }))
  await draft.fill('See you then')
  await chat(page).getByRole('button', { name: 'Send' }).click()
  await expect(chat(page)).toContainText('Your last answer is not confirmed')
  await expect(draft).toHaveValue('')
  await draft.fill('One more thing')
  await expect.poll(() => verbs('draft').at(-1)?.stdin).toBe('One more thing')
  await row(/Bo Example/).click()
  await row(/Ada Example/).click()
  await expect(draft).toHaveValue('One more thing')
})

test('a Check now that began before a send cannot hide the answer or bring Send back', async ({ page }) => {
  await openInbox(page)
  let release = () => {}
  const sent = new Promise<void>((r) => (release = r))
  let checked = () => {}
  const read = new Promise<void>((r) => (checked = r))
  await page.route('**/check', async (route) => {
    const before = await route.fetch()
    checked()
    await sent
    await route.fulfill({ response: before })
  })
  await page.getByRole('button', { name: 'Check now' }).click()
  await read
  await page.getByRole('textbox', { name: 'Draft' }).fill('See you then')
  await chat(page).getByRole('button', { name: 'Send' }).click()
  const answer = chat(page).locator('.rp-msg.me', { hasText: 'See you then' })
  await expect(answer).toBeVisible()
  release()
  await expect(page.getByRole('button', { name: 'Check now' })).toBeEnabled()
  // give a wrong redraw the time to happen
  await page.waitForTimeout(500)
  await expect(answer).toBeVisible()
  await expect(chat(page).getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
})

test('a send waits for the draft an earlier panel of the same person is still saving', async ({ page }) => {
  await openInbox(page)
  const row = (name: RegExp) => page.getByRole('navigation', { name: 'People' }).getByRole('button', { name })
  const draft = page.getByRole('textbox', { name: 'Draft' })
  let release = () => {}
  const looked = new Promise<void>((r) => (release = r))
  let first = true
  await page.route('**/draft', async (route) => {
    if (first) {
      first = false
      await looked
    }
    await route.continue()
  })
  let requests = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/send')) requests++
  })
  await draft.fill('See you then')
  await row(/Bo Example/).click()
  await row(/Ada Example/).click()
  await draft.fill('See you then')
  await chat(page).getByRole('button', { name: 'Send' }).click()
  await page.waitForTimeout(500)
  expect(requests).toBe(0)
  release()
  await expect(chat(page).locator('.rp-msg.me', { hasText: 'See you then' })).toBeVisible()
  expect(requests).toBe(1)
})

test('a suggestion: Copy takes exactly its text, Put in draft fills the box, and neither happens by itself', async ({ page }) => {
  await openInbox(page, { ...FULL, draft: 'My own words' })
  const draft = page.getByRole('textbox', { name: 'Draft' })
  await expect(assistant(page).getByText('Suggested answer')).toBeVisible()
  await expect(draft).toHaveValue('My own words')
  await assistant(page).getByRole('button', { name: 'Copy' }).click()
  await expect(assistant(page).getByRole('status')).toHaveText('Copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(SUGGESTION.draft)
  await expect(draft).toHaveValue('My own words')
  await assistant(page).getByRole('button', { name: 'Put in draft' }).click()
  await expect(draft).toHaveValue(SUGGESTION.draft)
  await expect.poll(() => verbs('draft').at(-1)?.stdin).toBe(SUGGESTION.draft)
})

test('Copy says so when the browser refuses the clipboard', async ({ page }) => {
  await openInbox(page, FULL)
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('denied'))
  })
  await assistant(page).getByRole('button', { name: 'Copy' }).click()
  await expect(assistant(page).getByRole('status')).toHaveText('Could not copy. Select the text and copy it')
})

test('the local time follows the clock', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-18T13:04:30Z') })
  await openInbox(page, { timezone: 'Europe/Berlin' })
  await expect(person(page)).toContainText('14:04 their time (UTC+1)')
  await page.clock.runFor(31_000)
  await expect(person(page)).toContainText('14:05 their time (UTC+1)')
  await page.clock.runFor(60_000)
  await expect(person(page)).toContainText('14:06 their time (UTC+1)')
})

test('1440×900 with every field filled: no page scroll, and at least 120 px of assistant log', async ({ page }) => {
  await openInbox(page, FULL)
  await expect(person(page).getByRole('link', { name: 'LinkedIn profile of Ada Example' })).toBeVisible()
  const height = () => page.locator('.rp-alog').evaluate((el) => el.clientHeight)
  expect(await height()).toBeGreaterThanOrEqual(120)
  // the worst case: a question being typed makes the box taller
  await page.getByRole('textbox', { name: 'Ask the assistant' }).fill('Shorter?\n'.repeat(12))
  await expect(assistant(page).getByRole('button', { name: 'Send to assistant' })).toBeVisible()
  expect(await height()).toBeGreaterThanOrEqual(120)
  expect(await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight)).toBe(0)
})

for (const width of [768, 375, 320]) {
  test(`${width} px: nothing scrolls sideways or is cut off, in the list and on the board`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await openInbox(page, {
      ...FULL,
      thread: ['sending', 'sent', 'confirmed', 'read', 'not-confirmed'].map((delivery) => ({ author: 'me', at: '2026-12-01T10:00:00.000Z', text: `Answer ${delivery}`, step: null, delivery })),
    })
    // anything wider than its own box, or past the right edge of the screen
    const cut = () =>
      page.locator('.rp').evaluate((root) =>
        [root, ...root.querySelectorAll<HTMLElement>('.rp-body, .rp-chat, .rp-thread, .rp-side, .rp-person, .rp-assistant, .rp-alog, .rp-ask, .rp-actions, .rp-btn, .rp-li, .rp-tick, .rp-board, .rp-col, .rp-card, .rp-head, .rp-chat-head')]
          .filter((el) => el.clientWidth > 0)
          .filter((el) => el.scrollWidth > el.clientWidth + (el.matches('.rp-li, .rp-tick') ? 40 : 1) || el.getBoundingClientRect().right > window.innerWidth + 1)
          .map((el) => el.className),
      )
    const list = page.getByRole('navigation', { name: 'People' })
    await list.getByRole('button', { name: /Ada Example/ }).click()
    await expect(chat(page).locator('.rp-tick')).toHaveCount(5)
    expect(await page.evaluate(() => window.innerWidth)).toBe(width)
    expect(await cut()).toEqual([])
    if (width < 740) {
      // big enough for a thumb
      for (const name of ['Put in draft', 'Copy']) {
        const box = await assistant(page).getByRole('button', { name, exact: true }).boundingBox()
        expect(box?.height).toBeGreaterThanOrEqual(40)
      }
    }
    const back = page.getByRole('button', { name: '← All replies' })
    if (await back.isVisible()) await back.click()
    await page.getByRole('button', { name: 'Board', exact: true }).click()
    await expect(page.locator('.rp-board')).toBeVisible()
    expect(await cut()).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  })
}
