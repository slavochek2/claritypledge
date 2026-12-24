// P1911: the Campaigns page as a board, in a browser, on an invented view only.
import { expect, test, type Page } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { fakeView } from '../server/__tests__/fixtures/p1873/fake-view.mjs'
import { INBOX_E2E_DIR } from '../playwright.inbox.config'

const LONG = 'A campaign with a very long title that has to wrap, about Verständigungsschwierigkeitenbewältigung'
const board = [
  { campaign: 'one', title: LONG, stage: 'draft', target_list_url: null },
  { campaign: 'two', title: 'Second campaign', stage: 'ready', target_list_url: 'https://docs.google.com/spreadsheets/d/two/edit' },
  { campaign: 'test-campaign', title: 'Test campaign', stage: 'running', target_list_url: null },
  { campaign: 'three', title: 'Third campaign', stage: 'paused', target_list_url: 'https://claude.ai/artifact/Ab12' },
  { campaign: 'four', title: 'Fourth campaign', stage: 'someday', target_list_url: 'https://evil.example/x' },
]

const RUNS = join(INBOX_E2E_DIR, 'runs.jsonl')
const runs = (verb: string): string[][] =>
  existsSync(RUNS) ? readFileSync(RUNS, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => r.verb === verb).map((r) => r.args) : []

async function openBoard(page: Page, width: number, over: object = {}) {
  mkdirSync(INBOX_E2E_DIR, { recursive: true })
  rmSync(RUNS, { force: true })
  writeFileSync(join(INBOX_E2E_DIR, 'view.json'), JSON.stringify({ ...fakeView(), board, ...over }))
  await page.setViewportSize({ width, height: width > 740 ? 900 : 700 })
  await page.addInitScript(() => localStorage.setItem('kanban-page', 'campaigns'))
  await page.goto('/')
  await expect(page.locator('.rp-col')).toHaveCount(5)
  expect(await page.evaluate(() => window.innerWidth)).toBe(width)
}

test('no campaigns: the note and the five empty columns are both on screen', async ({ page }) => {
  await openBoard(page, 1440, { campaigns: [], board: [] })
  await expect(page.getByText('No campaigns yet')).toBeInViewport()
  await expect(page.locator('.rp-col').last()).toBeInViewport()
})

for (const width of [1440, 1024, 768, 375, 320]) {
  test(`${width} px: five columns in order, and the page does not scroll sideways`, async ({ page }) => {
    await openBoard(page, width)
    const cols = await page.locator('.rp-col').evaluateAll((els) => els.map((el) => ({ label: el.getAttribute('aria-label'), x: el.getBoundingClientRect().x, y: el.getBoundingClientRect().y })))
    expect(cols.map((c) => c.label)).toEqual(['Draft', 'Ready', 'Running', 'Paused', 'Done'])
    for (let i = 1; i < 5; i++) {
      if (width > 740) expect(cols[i].x).toBeGreaterThan(cols[i - 1].x)
      else expect(cols[i].y).toBeGreaterThan(cols[i - 1].y)
      if (width > 740) expect(cols[i].y).toBe(cols[0].y)
      else expect(cols[i].x).toBe(cols[0].x)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (width >= 1024) expect(await page.locator('.rp-board').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    const cut = await page.locator('.rp-col, .rp-ccard').evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent))
    expect(cut).toEqual([])
    if (process.env.INBOX_E2E_SHOTS) await page.screenshot({ path: join(process.env.INBOX_E2E_SHOTS, `p1911-${width}.png`) })
  })
}

const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const card = (page: Page, name: string | RegExp) => page.locator('.rp-ccard').filter({ hasText: name })

/** A hand moves in steps; one jump fires no dragover on the column, so nothing is dropped. */
async function drag(page: Page, name: string, to: string) {
  await card(page, name).hover()
  await page.mouse.down()
  const box = await column(page, to).boundingBox()
  if (!box) throw new Error(`no column ${to}`)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 })
  await expect(column(page, to)).toHaveAttribute('data-over', 'true')
  await page.mouse.up()
}

test('every card opens its own page, and the links are there', async ({ page, context }) => {
  await context.route(/docs\.google\.com|claude\.ai/, (r) => r.fulfill({ contentType: 'text/html', body: 'stub' }))
  await openBoard(page, 1440)
  await expect(page.locator('.rp-board a')).toHaveCount(0)
  await expect(page.locator('.rp-ccard')).toHaveCount(5)
  for (const [name, url] of [['Second campaign', 'https://docs.google.com/spreadsheets/d/two/edit'], ['Third campaign', 'https://claude.ai/artifact/Ab12'], ['Fourth campaign', null], ['Test campaign', null]] as const) {
    await card(page, name).click()
    await expect(page.getByRole('heading', { name })).toBeVisible()
    await expect(page.getByText(name === 'Test campaign' ? 'Results by message' : 'No numbers yet')).toBeVisible()
    if (process.env.INBOX_E2E_SHOTS) await page.screenshot({ path: join(process.env.INBOX_E2E_SHOTS, `p1911-open-${name.split(' ')[0]}.png`) })
    if (url) {
      const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Target list' }).click()])
      await tab.waitForLoadState()
      expect(tab.url()).toBe(url)
      await tab.close()
    } else await expect(page.getByText('No links yet')).toBeVisible()
    await page.getByRole('button', { name: '← All campaigns' }).click()
    await expect(page.locator('.rp-col')).toHaveCount(5)
  }
})

test('dragging a card changes its status, and the change survives a reload', async ({ page }) => {
  await openBoard(page, 1440)
  await drag(page, 'Third campaign', 'Done')
  await expect(column(page, 'Done').getByText('Third campaign')).toBeVisible()
  await expect(page.getByText('Linked Helper')).toHaveCount(0)
  // one that also runs in the sending app: the page says what the move does not do
  await drag(page, 'Test campaign', 'Paused')
  await expect(page.getByText('Test campaign: This changes the label only. Linked Helper keeps sending until you pause it there.')).toBeVisible()
  if (process.env.INBOX_E2E_SHOTS) await page.screenshot({ path: join(process.env.INBOX_E2E_SHOTS, 'p1911-moved.png') })
  // an unknown status leaves "not recognised" behind, also inside Draft
  await drag(page, 'Fourth campaign', 'Draft')
  await expect(page.getByText('Status not recognised')).toHaveCount(0)
  await expect.poll(() => runs('set-stage')).toEqual([['three', 'done'], ['test-campaign', 'paused'], ['four', 'draft']])
  await page.reload()
  await expect(column(page, 'Done').getByText('Third campaign')).toBeVisible()
  await expect(column(page, 'Paused').getByText('Test campaign')).toBeVisible()
})

test('a long title is whole on the opened page at 320 px', async ({ page }) => {
  await openBoard(page, 320)
  await card(page, LONG).click()
  const right = await page.locator('.rp-head h2').evaluate((el) => {
    const text = document.createRange()
    text.selectNodeContents(el)
    return text.getBoundingClientRect().right
  })
  expect(right).toBeLessThanOrEqual(320)
})

test('the status menu on the opened page moves the card, also on a phone', async ({ page }) => {
  await openBoard(page, 375)
  await card(page, 'Fourth campaign').click()
  const menu = page.getByRole('combobox', { name: 'Status' })
  await expect(menu.locator('option:checked')).toHaveText('Status not recognised')
  await menu.selectOption('ready')
  await expect(menu).toHaveValue('ready')
  if (process.env.INBOX_E2E_SHOTS) await page.screenshot({ path: join(process.env.INBOX_E2E_SHOTS, 'p1911-open-phone.png') })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByRole('button', { name: '← All campaigns' }).click()
  await expect(column(page, 'Ready').getByText('Fourth campaign')).toBeVisible()
  await expect.poll(() => runs('set-stage')).toEqual([['four', 'ready']])
})

test('a move that cannot be saved goes back and says so', async ({ page }) => {
  await openBoard(page, 1440, { refuse_stage: true })
  await drag(page, 'Third campaign', 'Done')
  await expect(page.getByText('Could not save the new status of Third campaign')).toBeVisible()
  await expect(column(page, 'Paused').getByText('Third campaign')).toBeVisible()
  // the same from the menu, two moves in a row: back to what is saved, not to the first of the two
  await card(page, 'Third campaign').click()
  const menu = page.getByRole('combobox', { name: 'Status' })
  await menu.selectOption('done')
  await menu.selectOption('ready')
  await expect.poll(() => runs('set-stage')).toEqual([['three', 'done'], ['three', 'done'], ['three', 'ready']])
  await expect(menu).toHaveValue('paused')
  // and the note is still there on the board
  await page.getByRole('button', { name: '← All campaigns' }).click()
  await expect(page.getByRole('alert')).toHaveText('Could not save the new status of Third campaign')
  await expect(column(page, 'Paused').getByText('Third campaign')).toBeVisible()
})
