// P1911: the Campaigns page as a board, in a browser, on an invented view only.
import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'fs'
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

async function openBoard(page: Page, width: number) {
  mkdirSync(INBOX_E2E_DIR, { recursive: true })
  writeFileSync(join(INBOX_E2E_DIR, 'view.json'), JSON.stringify({ ...fakeView(), board }))
  await page.setViewportSize({ width, height: width > 740 ? 900 : 700 })
  await page.addInitScript(() => localStorage.setItem('kanban-page', 'campaigns'))
  await page.goto('/')
  await expect(page.locator('.rp-col')).toHaveCount(5)
  expect(await page.evaluate(() => window.innerWidth)).toBe(width)
}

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

test('a card opens its target list in a new tab, or the detail view and back', async ({ page, context }) => {
  await context.route(/docs\.google\.com|claude\.ai/, (r) => r.fulfill({ contentType: 'text/html', body: 'stub' }))
  await openBoard(page, 1440)
  for (const [name, url] of [['Second campaign', 'https://docs.google.com/spreadsheets/d/two/edit'], ['Third campaign', 'https://claude.ai/artifact/Ab12']] as const) {
    const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name }).click()])
    await tab.waitForLoadState()
    expect(tab.url()).toBe(url)
    await tab.close()
  }
  const draft = page.locator('.rp-col[aria-label="Draft"]')
  await expect(draft.locator('.rp-ccard')).toHaveCount(2)
  await expect(draft.getByRole('link')).toHaveCount(0)
  await expect(draft.getByText('Status not recognised')).toBeVisible()
  await page.getByRole('button', { name: /Test campaign/ }).click()
  await expect(page.getByRole('heading', { name: 'Results by message' })).toBeVisible()
  await page.getByRole('button', { name: '← All campaigns' }).click()
  await expect(page.locator('.rp-col')).toHaveCount(5)
})
