// P1883: what only a real browser can show — where a dropped card lands, settling an answer, the newest
// message on a phone, the way back to the board, the folded side menu. Invented people only.

import { expect, test, type Page } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { INBOX_E2E_DIR } from '../playwright.inbox.config'
import { fakeView } from '../server/__tests__/fixtures/p1873/fake-view.mjs'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any
const VIEW = join(INBOX_E2E_DIR, 'view.json')
const RUNS = join(INBOX_E2E_DIR, 'runs.jsonl')
const SHOTS = process.env.INBOX_E2E_SHOTS // a folder: also keep a picture of each state
const CHAT = 'https://www.linkedin.com/messaging/thread/x/'
const NOT_CONFIRMED = 'Your last answer is not confirmed. Check the chat in LinkedIn.'
const stuck = (text = 'Our answer') => ({ author: 'me', at: '2026-12-01T10:00:00.000Z', text, step: null, delivery: 'not-confirmed' })

const verbs = (verb: string) =>
  (existsSync(RUNS) ? readFileSync(RUNS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { verb: string; args: string[]; stdin: string }) : []).filter((r) => r.verb === verb)
const stored = (): Raw => JSON.parse(readFileSync(VIEW, 'utf8'))
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

async function openInbox(page: Page, mutate: (raw: Raw) => void = () => {}, mode: 'list' | 'board' = 'list') {
  mkdirSync(INBOX_E2E_DIR, { recursive: true })
  rmSync(RUNS, { force: true })
  const raw = fakeView(true) as Raw
  mutate(raw)
  writeFileSync(VIEW, JSON.stringify(raw))
  await page.addInitScript((m) => {
    localStorage.setItem('kanban-page', 'replies')
    if (!sessionStorage.getItem('seeded')) localStorage.setItem('kanban-replies-view', m)
    sessionStorage.setItem('seeded', '1')
  }, mode)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible()
}

/** Two campaigns. "To answer": Ada (10:00), Second Ada (09:30), Bo (09:00). Meeting: Cy. Dropped: Di. */
function three(raw: Raw) {
  const second = JSON.parse(JSON.stringify(raw.campaigns[0]))
  second.campaign = 'second'
  Object.assign(second.meta, { title: 'Second campaign', short: 'Second' })
  second.leads = [{ ...second.leads[0], campaign: 'second', id: '2000', name: 'Flo Example', first: 'Flo', at: '2026-12-01T09:30:00.000Z' }]
  raw.campaigns.push(second)
  const [ada, bo] = raw.campaigns[0].leads
  ada.at = '2026-12-01T10:00:00.000Z'
  Object.assign(bo, { status: 'answer', at: '2026-12-01T09:00:00.000Z' })
}

const chat = (page: Page) => page.getByRole('region', { name: 'Chat' })
const people = (page: Page) => page.getByRole('navigation', { name: 'People' })
const row = (page: Page, name: RegExp) => people(page).getByRole('button', { name })
const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const draft = (page: Page) => page.getByRole('textbox', { name: 'Draft' })
const send = (page: Page) => chat(page).getByRole('button', { name: 'Send', exact: true })
const order = (page: Page, name: string) => column(page, name).locator('[data-card] button').evaluateAll((els) => els.map((e) => /(Ada|Bo|Cy|Di|Flo) Example/.exec(e.textContent ?? '')?.[1]))

/** Drop `who` at the upper or lower edge of `target`'s card, in steps as a hand moves. */
async function drop(page: Page, who: RegExp, target: RegExp, edge: 'above' | 'below') {
  await page.locator('.rp-card').getByRole('button', { name: who }).hover()
  await page.mouse.down()
  const box = await page.locator('[data-card]', { has: page.getByRole('button', { name: target }) }).boundingBox()
  if (!box) throw new Error('no such card')
  const y = edge === 'above' ? box.y + 4 : box.y + box.height - 4
  await page.mouse.move(box.x + box.width / 2, y, { steps: 10 })
  await page.mouse.move(box.x + box.width / 2 + 2, y, { steps: 2 })
  await page.mouse.up()
}

test('a dropped card stays between its neighbours, across campaigns, after a reload and in the list', async ({ page }) => {
  await openInbox(page, three, 'board')
  await expect.poll(() => order(page, 'To answer')).toEqual(['Ada', 'Flo', 'Bo'])
  await drop(page, /Bo Example/, /Flo Example/, 'above')
  await expect.poll(() => order(page, 'To answer')).toEqual(['Ada', 'Bo', 'Flo'])
  // inside the same column: the status it already had, in one command, and no status change
  expect(verbs('move').map((r) => r.args.slice(0, 3))).toEqual([['test-campaign', '1001', 'answer']])
  expect(verbs('set-status')).toEqual([])
  await page.reload()
  await expect.poll(() => order(page, 'To answer')).toEqual(['Ada', 'Bo', 'Flo'])
  // to the very top, and to the very end
  await drop(page, /Flo Example/, /Ada Example/, 'above')
  await expect.poll(() => order(page, 'To answer')).toEqual(['Flo', 'Ada', 'Bo'])
  await drop(page, /Flo Example/, /Bo Example/, 'below')
  await expect.poll(() => order(page, 'To answer')).toEqual(['Ada', 'Bo', 'Flo'])
  await page.getByRole('button', { name: 'List', exact: true }).click()
  const names = await people(page).getByRole('button').evaluateAll((els) => els.map((e) => /(Ada|Bo|Cy|Di|Flo) Example/.exec(e.textContent ?? '')?.[1]))
  expect(names.slice(0, 3)).toEqual(['Ada', 'Bo', 'Flo'])
})

test('a drop in a column that is out of date does not bring an answered person back', async ({ page }) => {
  await openInbox(page, three, 'board')
  await expect.poll(() => order(page, 'To answer')).toEqual(['Ada', 'Flo', 'Bo'])
  // answered in LinkedIn meanwhile; the page still shows the card under To answer
  const view = stored()
  Object.assign(view.campaigns[0].leads[0], { status: 'answered', send_hold: 'already-answered' })
  writeFileSync(VIEW, JSON.stringify(view))
  await drop(page, /Ada Example/, /Bo Example/, 'below')
  await expect.poll(() => order(page, 'Answered')).toEqual(['Ada'])
  expect(verbs('move')[0].args.slice(-2)).toEqual(['--from', 'answer'])
  expect(stored().campaigns[0].leads[0].send_hold).toBe('already-answered')
})

test('a drop into another column sets status and place at once; a drop where it was does nothing', async ({ page }) => {
  await openInbox(page, three, 'board')
  await drop(page, /Ada Example/, /Cy Example/, 'below')
  await expect.poll(() => order(page, 'Meeting')).toEqual(['Cy', 'Ada'])
  expect(verbs('move')).toHaveLength(1)
  await drop(page, /Ada Example/, /Cy Example/, 'below')
  await page.waitForTimeout(300)
  expect(verbs('move')).toHaveLength(1)
  await page.reload()
  await expect.poll(() => order(page, 'Meeting')).toEqual(['Cy', 'Ada'])
})

test('"not in the chat" gives the text back and releases Send; a typed text is left alone', async ({ page }) => {
  const seed = (raw: Raw) => Object.assign(raw.campaigns[0].leads[0], { chat_url: CHAT, thread: [stuck()], send_hold: 'earlier-answer-not-confirmed' })
  await openInbox(page, seed)
  await expect(send(page)).toBeDisabled()
  await expect(chat(page)).toContainText(NOT_CONFIRMED)
  await shot(page, 'not-confirmed')
  await chat(page).getByRole('button', { name: 'It is not in the chat' }).click()
  await expect(draft(page)).toHaveValue('Our answer')
  await expect(send(page)).toBeEnabled()
  expect(verbs('resolve-send').map((r) => r.args)).toEqual([['test-campaign', '1000', 'not-sent']])
  // the text is saved, not only on screen
  await expect.poll(() => verbs('draft').at(-1)?.stdin).toBe('Our answer')
  expect(verbs('send')).toEqual([])

  await openInbox(page, seed)
  await draft(page).fill('Typed since')
  await chat(page).getByRole('button', { name: 'It is not in the chat' }).click()
  await expect(send(page)).toBeEnabled()
  await expect(draft(page)).toHaveValue('Typed since')
})

test('"in the chat" confirms the answer and keeps Send off', async ({ page }) => {
  await openInbox(page, (raw) => Object.assign(raw.campaigns[0].leads[0], { thread: [stuck()] }))
  await chat(page).getByRole('button', { name: 'It is in the chat', exact: true }).click()
  await expect(chat(page).getByRole('img', { name: 'Seen in the LinkedIn chat' })).toBeVisible()
  await expect(send(page)).toBeDisabled()
  await expect(chat(page)).toContainText('You have answered. Move the person back to To answer to write again.')
  await expect(chat(page).getByRole('button', { name: /in the chat/ })).toHaveCount(0)
})

test('a send this page saw time out: nothing to settle keeps the hold, settling releases it', async ({ page }) => {
  await openInbox(page)
  await page.route('**/send', (route) => route.fulfill({ json: { state: 'not-confirmed' } }))
  await draft(page).fill('See you then')
  await send(page).click()
  const no = chat(page).getByRole('button', { name: 'It is not in the chat' })
  await no.click()
  await expect(page.getByText('Could not save the change. Try again').first()).toBeVisible()
  await expect(send(page)).toBeDisabled()
  // the command knows about it by the next read
  const view = stored()
  view.campaigns[0].leads[0].thread.push(stuck('See you then'))
  writeFileSync(VIEW, JSON.stringify(view))
  await page.getByRole('button', { name: 'Check now' }).click()
  await expect(chat(page).locator('.rp-msg.me', { hasText: 'See you then' })).toBeVisible()
  await no.click()
  await expect(send(page)).toBeEnabled()
  await expect(draft(page)).toHaveValue('See you then')
})

test('the first answer holds everyone until one click, and survives a reload and a check', async ({ page }) => {
  await openInbox(page, (raw) => {
    three(raw)
    raw.first_send = { campaign: 'second', lead: '2000' }
    raw.campaigns[1].leads[0].chat_url = CHAT
    for (const c of raw.campaigns) for (const l of c.leads) Object.assign(l, { send_hold: 'check-the-first-answer-first', draft: 'Hi' })
  })
  const held = async () => {
    for (const name of [/Ada Example/, /Bo Example/, /Flo Example/]) {
      await row(page, name).click()
      await expect(send(page)).toBeDisabled()
      await expect(chat(page)).toContainText('Check your first answer in LinkedIn first. Flo Example')
    }
  }
  await held()
  await shot(page, 'first-answer')
  await page.reload()
  await held()
  await page.getByRole('button', { name: 'Check now' }).click()
  await expect.poll(() => verbs('fetch').length).toBe(1)
  await held()
  // also when the filter leaves that person out
  await page.getByRole('combobox', { name: /campaign/i }).selectOption('test-campaign')
  await row(page, /Ada Example/).click()
  await expect(chat(page).getByRole('link', { name: 'Flo Example' })).toHaveAttribute('href', CHAT)
  await chat(page).getByRole('button', { name: 'It arrived' }).click()
  await expect(send(page)).toBeEnabled()
  await row(page, /Bo Example/).click()
  await expect(send(page)).toBeEnabled()
  expect(verbs('first-send-checked')).toHaveLength(1)
  expect(verbs('send')).toEqual([])
})

test('Send names the message on screen; when they wrote again nothing goes out and the draft stays', async ({ page }) => {
  await openInbox(page, (raw) =>
    Object.assign(raw.campaigns[0].leads[0], { reply_version: 'v1', next_reply: { author: 'them', at: '2026-12-01T12:00:00.000Z', text: 'One more question', step: null } }),
  )
  await draft(page).fill('See you then')
  await send(page).click()
  await expect(chat(page).locator('.rp-msg', { hasText: 'One more question' })).toBeVisible()
  await expect(chat(page)).toContainText('They wrote again. Read the new message first.')
  await expect(draft(page)).toHaveValue('See you then')
  // read and answered: the note goes
  await draft(page).fill('See you then, and yes')
  await expect(chat(page)).not.toContainText('They wrote again')
  expect(verbs('send')[0].args).toEqual(['test-campaign', '1000', '--version', 'v1'])
  await expect(chat(page).locator('.rp-msg.me', { hasText: 'See you then' })).toHaveCount(0)
})

test('a refusal the page does not know is a sentence, not a code', async ({ page }) => {
  await openInbox(page, (raw) => (raw.campaigns[0].leads[0].refuse = 'some-new-code'))
  await draft(page).fill('Hi')
  await send(page).click()
  await expect(chat(page)).toContainText('Sending is not possible right now. Copy the answer and send it in LinkedIn.')
  await expect(page.locator('body')).not.toContainText('some-new-code')
})

test('375 px: the newest message is on screen, and back returns where the person was opened', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 })
  await openInbox(page, (raw) => Object.assign(raw.campaigns[0].leads[0], { thread: (fakeView(true, 4, true) as Raw).campaigns[0].leads[0].thread }))
  const back = page.getByRole('button', { name: '← All replies' })
  await row(page, /Ada Example/).click()
  await expect(chat(page).getByText('Invented message 30.')).toBeInViewport()
  await shot(page, 'phone-chat')
  await back.click()
  await expect(row(page, /Ada Example/)).toBeVisible()
  // again, after another person was on screen
  await row(page, /Bo Example/).click()
  await back.click()
  await row(page, /Ada Example/).click()
  await expect(chat(page).getByText('Invented message 30.')).toBeInViewport()
  await back.click()

  await page.getByRole('button', { name: 'Board', exact: true }).click()
  await page.locator('.rp-card').getByRole('button', { name: /Ada Example/ }).click()
  await expect(chat(page).getByText('Invented message 30.')).toBeInViewport()
  await back.click()
  await expect(page.locator('.rp-board')).toBeVisible()
})

test('a phone starts with the side menu folded on every page, and a wider screen keeps its own choice', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 })
  await openInbox(page)
  const width = () => page.locator('.rp').evaluate((el) => el.getBoundingClientRect().width)
  expect(await width()).toBeGreaterThan(290)
  const toggle = page.getByTitle('Expand sidebar')
  await toggle.click()
  await expect.poll(width).toBeLessThan(260)
  // opened by hand there: not remembered, neither for the phone nor for the desktop
  await page.reload()
  await expect.poll(width).toBeGreaterThan(290)
  expect(await page.evaluate(() => localStorage.getItem('kanban-sidebar-collapsed'))).toBeNull()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.reload()
  await expect.poll(width).toBeLessThan(1300)
})

test('people invited by hand are in the list, the board and the filter, and not on the Campaigns page', async ({ page }) => {
  const seed = (raw: Raw) => {
    three(raw)
    Object.assign(raw.campaigns[1], { direct: true })
    Object.assign(raw.campaigns[1].meta, { title: 'Invited by hand', short: 'By hand' })
    raw.campaigns[0].numbers.mismatches = { beeper_lacks: 2, app_lacks: 0 }
  }
  await openInbox(page, seed)
  await expect(row(page, /Flo Example/)).toBeVisible()
  await page.getByRole('combobox', { name: /campaign/i }).selectOption('second')
  await expect(people(page).getByRole('button')).toHaveCount(1)
  await page.getByRole('button', { name: 'Board', exact: true }).click()
  await expect(column(page, 'To answer').getByRole('button', { name: /Flo Example/ })).toBeVisible()
  await page.getByRole('button', { name: 'Campaigns' }).click()
  await expect(page.getByText('Messages missing after 24 hours: 2 in Beeper')).toBeVisible()
  await expect(page.getByText('Invited by hand')).toHaveCount(0)
  await shot(page, 'campaigns')
})

for (const width of [1440, 768, 375, 320]) {
  test(`${width} px: the longest reason, both buttons and the board fit`, async ({ page }) => {
    await page.setViewportSize({ width, height: width > 740 ? 900 : 700 })
    await openInbox(page, (raw) => {
      three(raw)
      raw.first_send = { campaign: 'test-campaign', lead: '1001' }
      Object.assign(raw.campaigns[0].leads[0], { chat_url: CHAT, thread: [stuck()] })
      Object.assign(raw.campaigns[0].leads[1], { chat_url: CHAT, name: 'Bo Example-With-A-Very-Long-Double-Barrelled-Family-Name' })
    })
    const cut = () =>
      page.locator('.rp').evaluate((root) =>
        [root, ...root.querySelectorAll<HTMLElement>('.rp-body, .rp-chat, .rp-chat-foot, .rp-actions, .rp-hold, .rp-btn, .rp-board, .rp-col, .rp-card, .rp-head, .rp-chat-head')]
          .filter((el) => el.clientWidth > 0 && (el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > window.innerWidth + 1))
          .map((el) => el.className),
      )
    expect(await page.evaluate(() => window.innerWidth)).toBe(width)
    await shot(page, `${width}-list`)
    const back = page.getByRole('button', { name: '← All replies' })
    for (const [name, button] of [[/Ada Example/, 'It is not in the chat'], [/Bo Example/, 'It arrived']] as const) {
      await row(page, name).click()
      const box = await chat(page).getByRole('button', { name: button }).boundingBox()
      expect(box && box.y + box.height).toBeLessThanOrEqual(width > 740 ? 900 : 700)
      if (width < 740) expect(box?.height).toBeGreaterThanOrEqual(40)
      expect(await cut()).toEqual([])
      await shot(page, `${width}-${button.replace(/ /g, '-')}`)
      if (await back.isVisible()) await back.click()
    }
    await page.getByRole('button', { name: 'Board', exact: true }).click()
    await expect(page.locator('.rp-board')).toBeVisible()
    expect(await cut()).toEqual([])
    await shot(page, `${width}-board`)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  })
}
