// P1991: the assistant goes on answering when another person is opened. Invented people only.

import { expect, test, type Page } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { INBOX_E2E_DIR } from '../playwright.inbox.config'
import { fakeView } from '../server/__tests__/fixtures/p1873/fake-view.mjs'

const RUNS = join(INBOX_E2E_DIR, 'runs.jsonl')
const ADA = '1000'
const BO = '1001'
const flag = (name: 'hold' | 'fail', id: string) => join(INBOX_E2E_DIR, `${name}-ask-${id}`)
const hold = (id: string) => writeFileSync(flag('hold', id), '')
const release = (id: string) => rmSync(flag('hold', id), { force: true })
const asks = () =>
  (existsSync(RUNS) ? readFileSync(RUNS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { verb: string; args: string[]; stdin: string }) : []).filter((r) => r.verb === 'ask')

async function openInbox(page: Page, first: Record<string, unknown> = {}) {
  mkdirSync(INBOX_E2E_DIR, { recursive: true })
  rmSync(RUNS, { force: true })
  for (const id of [ADA, BO]) for (const f of ['hold', 'fail'] as const) rmSync(flag(f, id), { force: true })
  const raw = fakeView(true)
  Object.assign(raw.campaigns[0].leads[0], first)
  writeFileSync(join(INBOX_E2E_DIR, 'view.json'), JSON.stringify(raw))
  await page.addInitScript(() => {
    localStorage.setItem('kanban-page', 'replies')
    localStorage.setItem('kanban-replies-view', 'list')
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible()
}
test.afterEach(() => {
  release(ADA)
  release(BO)
})

const assistant = (page: Page) => page.getByRole('region', { name: 'Assistant' })
const box = (page: Page) => page.getByRole('textbox', { name: 'Ask the assistant' })
const row = (page: Page, name: RegExp) => page.getByRole('navigation', { name: 'People' }).getByRole('button', { name })
const open = async (page: Page, name: 'Ada' | 'Bo') => {
  await row(page, new RegExp(`${name} Example`)).click()
  await expect(page.getByRole('region', { name: 'Person' })).toContainText(`${name} Example`)
}
const ask = async (page: Page, text: string) => {
  await box(page).fill(text)
  await box(page).press('Enter')
}

test('an answer arrives for the person it was asked about, while another one is open', async ({ page }) => {
  await openInbox(page)
  await open(page, 'Ada')
  hold(ADA)
  await ask(page, 'About Ada?')
  await expect(assistant(page).getByText('Thinking')).toBeVisible()
  await open(page, 'Bo')
  await expect(assistant(page).getByText('Thinking')).toHaveCount(0)
  await open(page, 'Ada')
  await expect(assistant(page).getByText('Thinking')).toBeVisible()
  await expect(assistant(page).getByText('About Ada?', { exact: true })).toBeVisible()
  await open(page, 'Bo')
  release(ADA)
  await expect(row(page, /Ada Example/)).toContainText('Assistant answered')
  await expect(assistant(page).getByText('Answer to: About Ada?')).toHaveCount(0)
  await open(page, 'Ada')
  await expect(assistant(page).getByText('Answer to: About Ada?')).toHaveCount(1)
  await expect(assistant(page).getByText('Thinking')).toHaveCount(0)
  await expect(row(page, /Ada Example/)).not.toContainText('Assistant answered')
  expect(asks()).toHaveLength(1)
})

test('two people can be asked at once, and each gets their own answer once', async ({ page }) => {
  await openInbox(page)
  await open(page, 'Ada')
  hold(ADA)
  hold(BO)
  await ask(page, 'About Ada?')
  await open(page, 'Bo')
  await ask(page, 'About Bo?')
  await expect(row(page, /Ada Example/)).toContainText('Assistant is thinking')
  await expect(row(page, /Bo Example/)).toContainText('Assistant is thinking')
  release(BO)
  await expect(assistant(page).getByText('Answer to: About Bo?')).toHaveCount(1)
  await expect(row(page, /Bo Example/)).not.toContainText('Assistant')
  release(ADA)
  await expect(row(page, /Ada Example/)).toContainText('Assistant answered')
  await open(page, 'Ada')
  await expect(assistant(page).getByText('Answer to: About Ada?')).toHaveCount(1)
  await expect(assistant(page).getByText('Answer to: About Bo?')).toHaveCount(0)
})

test('a check that began before the answer neither hides it nor shows it twice', async ({ page }) => {
  await openInbox(page)
  await open(page, 'Ada')
  hold(ADA)
  await ask(page, 'About Ada?')
  // the check reads the view now, and delivers it only after the answer
  let deliver = () => {}
  const wait = new Promise<void>((r) => (deliver = r))
  let held = () => {}
  const read = new Promise<void>((r) => (held = r))
  await page.route('**/api/replies/check', async (route) => {
    const old = await route.fetch()
    held()
    await wait
    await route.fulfill({ response: old })
  })
  await page.getByRole('button', { name: 'Check now' }).click()
  await read
  release(ADA)
  await expect(assistant(page).getByText('Answer to: About Ada?')).toHaveCount(1)
  deliver()
  await expect(page.getByRole('button', { name: 'Check now' })).toBeEnabled()
  await expect(assistant(page).getByText('Answer to: About Ada?')).toHaveCount(1)
  await expect(assistant(page).getByText('About Ada?', { exact: true })).toHaveCount(1)
})

test('an answer the page has already read from the store is not shown twice', async ({ page }) => {
  await openInbox(page)
  await open(page, 'Ada')
  let deliver = () => {}
  const wait = new Promise<void>((r) => (deliver = r))
  let held = () => {}
  const stored = new Promise<void>((r) => (held = r))
  await page.route('**/ask', async (route) => {
    const answer = await route.fetch()
    held()
    await wait
    await route.fulfill({ response: answer })
  })
  await ask(page, 'About Ada?')
  await stored
  await page.getByRole('button', { name: 'Check now' }).click()
  await expect(assistant(page).getByText('Answer to: About Ada?')).toHaveCount(1)
  await expect(assistant(page).getByText('Thinking')).toHaveCount(0)
  await expect(assistant(page).getByText('About Ada?', { exact: true })).toHaveCount(1)
  deliver()
  await page.waitForTimeout(300)
  await expect(assistant(page).getByText('Answer to: About Ada?')).toHaveCount(1)
  await expect(assistant(page).getByText('About Ada?', { exact: true })).toHaveCount(1)
})

test('a failed question is marked, goes back into the box, and can be sent again', async ({ page }) => {
  await openInbox(page)
  await open(page, 'Ada')
  hold(ADA)
  writeFileSync(flag('fail', ADA), '')
  await ask(page, 'About Ada?')
  await open(page, 'Bo')
  release(ADA)
  await expect(row(page, /Ada Example/)).toContainText('Assistant did not answer')
  await open(page, 'Ada')
  await expect(box(page)).toHaveValue('About Ada?')
  await expect(assistant(page).getByRole('alert')).toContainText('The assistant did not answer')
  await expect(row(page, /Ada Example/)).not.toContainText('Assistant')
  // still there after looking at someone else
  await open(page, 'Bo')
  await open(page, 'Ada')
  rmSync(flag('fail', ADA))
  await expect(box(page)).toHaveValue('About Ada?')
  await assistant(page).getByRole('button', { name: 'Send to assistant' }).click()
  await expect(assistant(page).getByText('Answer to: About Ada?')).toHaveCount(1)
  await expect(assistant(page).getByRole('alert')).toHaveCount(0)
  expect(asks().map((r) => r.stdin)).toEqual(['About Ada?', 'About Ada?'])
})

test('a failed question does not lose what was typed since, and a later read that has its answer ends the failure', async ({ page }) => {
  await openInbox(page)
  await open(page, 'Ada')
  // the command answers and stores it, and the page never hears: the connection broke
  let broken = () => {}
  const wait = new Promise<void>((r) => (broken = r))
  await page.route('**/ask', async (route) => {
    await route.fetch()
    await wait
    await route.abort()
  })
  await ask(page, 'About Ada?')
  await box(page).fill('And this')
  broken()
  await expect(assistant(page).getByRole('alert')).toBeVisible()
  await expect(box(page)).toHaveValue('About Ada?\nAnd this')
  await page.getByRole('button', { name: 'Check now' }).click()
  await expect(assistant(page).getByText('Answer to: About Ada?')).toHaveCount(1)
  await expect(assistant(page).getByRole('alert')).toHaveCount(0)
  // answered: it must not stand ready to be asked again
  await expect(box(page)).toHaveValue('And this')
})

test('a question whose answer a check already brought does not come back when its own reply breaks', async ({ page }) => {
  await openInbox(page)
  await open(page, 'Ada')
  let broken = () => {}
  const wait = new Promise<void>((r) => (broken = r))
  let stored = () => {}
  const isStored = new Promise<void>((r) => (stored = r))
  await page.route('**/ask', async (route) => {
    await route.fetch()
    stored()
    await wait
    await route.abort()
  })
  await ask(page, 'About Ada?')
  await isStored
  await page.getByRole('button', { name: 'Check now' }).click()
  await expect(assistant(page).getByText('Answer to: About Ada?')).toHaveCount(1)
  const failed = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/ask'))
  broken()
  await failed
  await page.waitForTimeout(300)
  await expect(box(page)).toHaveValue('')
  await expect(assistant(page).getByRole('alert')).toHaveCount(0)
})

test('on a phone the answered mark stays until the answer is on screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 })
  await openInbox(page)
  const back = page.getByRole('button', { name: '← All replies' })
  await open(page, 'Ada')
  hold(ADA)
  await ask(page, 'About Ada?')
  await back.click()
  release(ADA)
  await expect(row(page, /Ada Example/)).toContainText('Assistant answered')
  // opened, but the answer stands below the chat
  await open(page, 'Ada')
  await page.waitForTimeout(300)
  await back.click()
  await expect(row(page, /Ada Example/)).toContainText('Assistant answered')
  await open(page, 'Ada')
  await box(page).scrollIntoViewIfNeeded()
  await expect(assistant(page).getByText('Answer to: About Ada?')).toBeVisible()
  await back.click()
  await expect(row(page, /Ada Example/)).not.toContainText('Assistant answered')
})

test('a question typed but not sent stays with its person', async ({ page }) => {
  await openInbox(page)
  await open(page, 'Ada')
  await box(page).fill('Half a question')
  await open(page, 'Bo')
  await expect(box(page)).toHaveValue('')
  await open(page, 'Ada')
  await expect(box(page)).toHaveValue('Half a question')
})

test('the send button is always there, asks once per double click, and focuses an empty box', async ({ page }) => {
  await openInbox(page)
  await open(page, 'Ada')
  const send = assistant(page).getByRole('button', { name: 'Send to assistant' })
  await expect(send).toBeVisible()
  await expect(assistant(page).getByRole('button', { name: 'Ask', exact: true })).toHaveCount(0)
  await send.click()
  await expect(box(page)).toBeFocused()
  expect(asks()).toHaveLength(0)
  hold(ADA)
  await box(page).fill('About Ada?')
  await send.evaluate((b: HTMLElement) => {
    b.click()
    b.click()
  })
  await expect(box(page)).toHaveValue('')
  await expect(box(page)).toBeFocused()
  release(ADA)
  await expect(assistant(page).getByText('Answer to: About Ada?')).toHaveCount(1)
  expect(asks()).toHaveLength(1)
})

test('there is room to work: column, text and question box', async ({ page }) => {
  await openInbox(page, {
    about: 'Invented person for tests, with a long story to tell. '.repeat(40),
    assistant: [{ who: 'ai', text: 'Hello', at: '2026-12-01T10:00:00Z' }],
  })
  const size = (sel: string) => page.locator(sel).first().evaluate((e) => ({ w: e.clientWidth, h: e.clientHeight, font: parseFloat(getComputedStyle(e).fontSize) }))
  expect((await size('.rp-assistant')).w).toBeGreaterThanOrEqual(440)
  expect((await size('.rp-ai')).font).toBeGreaterThanOrEqual(15)
  expect((await size('.rp-alog')).h).toBeGreaterThanOrEqual(300)
  // the box grows with the question, and the long "about" opens on request
  const before = (await size('.rp-assistant textarea')).h
  await box(page).fill('line\n'.repeat(6))
  expect((await size('.rp-assistant textarea')).h).toBeGreaterThan(before)
  const about = (await size('.rp-p-about')).h
  await page.getByRole('button', { name: 'Show more' }).click()
  expect((await size('.rp-p-about')).h).toBeGreaterThan(about)
})

test('1200 px: the wider assistant does not squeeze the chat below the width it had', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 })
  await openInbox(page)
  // the board's own menu stands on the left, so the three panes have far less than 1200 px
  expect(await page.getByRole('region', { name: 'Chat' }).evaluate((e) => e.clientWidth)).toBeGreaterThanOrEqual(290)
  expect(await page.locator('.rp').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
})
