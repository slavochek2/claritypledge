// P1991: what stands around the pages: no row that does nothing, and no blank board when one page fails.

import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { INBOX_E2E_DIR } from '../playwright.inbox.config'
import { fakeView } from '../server/__tests__/fixtures/p1873/fake-view.mjs'

const spec = (id: string, title: string, tags: unknown[]) => ({
  id, path: `/x/${id}.md`, title, status: 'week', type: 'bug', tags, rank: 1, blocked_by: [], content: '',
})

async function openPage(page: Page, name: 'board' | 'replies', specs: unknown[] = []) {
  mkdirSync(INBOX_E2E_DIR, { recursive: true })
  writeFileSync(join(INBOX_E2E_DIR, 'view.json'), JSON.stringify(fakeView(true)))
  await page.route('**/api/features**', (r) => r.fulfill({ json: specs }))
  await page.addInitScript((p) => {
    if (!sessionStorage.getItem('seeded')) localStorage.setItem('kanban-page', p)
    sessionStorage.setItem('seeded', '1')
  }, name)
  await page.goto('/')
}

test('a page that cannot be drawn says so, and the menu still leads to the others', async ({ page }) => {
  // a tag that is not text: the server no longer sends one, so it is put into the answer here
  await openPage(page, 'board', [spec('p1_bad', 'Bad card', [409])])
  await expect(page.getByRole('alert')).toContainText('This page could not be shown')
  // once the data is right again, Reload brings the page back
  await page.route('**/api/features**', (r) => r.fulfill({ json: [spec('p1_bad', 'Bad card', ['409'])] }))
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(page.getByText('Bad card')).toBeVisible()
  await page.route('**/api/features**', (r) => r.fulfill({ json: [spec('p1_bad', 'Bad card', [409])] }))
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('This page could not be shown')
  await page.getByRole('button', { name: '📨 Inbox', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('search stands on the board, where it filters, and not on the Inbox', async ({ page }) => {
  await openPage(page, 'board', [spec('p1_apples', 'Apples', ['a']), spec('p2_pears', 'Pears', ['b'])])
  await expect(page.getByText('Pears')).toBeVisible()
  await page.getByRole('textbox', { name: 'Search titles' }).fill('appl')
  await expect(page.getByText('Apples')).toBeVisible()
  await expect(page.getByText('Pears')).toHaveCount(0)
  await page.getByRole('button', { name: '📨 Inbox', exact: true }).click()
  const heading = page.getByRole('heading', { name: 'Inbox', exact: true })
  await expect(heading).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Search titles' })).toHaveCount(0)
  // the page begins at the top of the window
  expect((await heading.boundingBox())?.y).toBeLessThan(30)
})

for (const width of [1440, 768, 375, 320]) {
  test(`${width} px: the board header fits`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await openPage(page, 'board', [spec('p1_apples', 'Apples', ['a'])])
    for (const el of [page.getByRole('textbox', { name: 'Search titles' }), page.getByTitle('Refresh'), page.getByText('Change Request', { exact: true }).locator('..')]) {
      await expect(el).toBeVisible()
      const box = await el.boundingBox()
      expect((box?.x ?? 0) + (box?.width ?? 9999)).toBeLessThanOrEqual(width)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  })
}

test('the list can be sorted, keeps the choice, and shows nothing above the group name', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 500 })
  await openPage(page, 'replies')
  const sort = page.getByRole('combobox', { name: 'Sort' })
  await sort.selectOption('Waiting longest')
  await page.reload()
  await expect(sort).toHaveValue('waiting')
  // the group's name sticks to the very top of the list, so no row can show above it
  const gap = await page.getByRole('navigation', { name: 'People' }).evaluate((n) => {
    n.scrollTop = 60
    return (n.querySelector('.rp-group')?.getBoundingClientRect().top ?? Infinity) - n.getBoundingClientRect().top
  })
  expect(gap).toBeLessThanOrEqual(0)
  // the board keeps the founder's own places
  await page.getByRole('button', { name: 'Board', exact: true }).click()
  await expect(sort).toHaveCount(0)
})

for (const [name, api] of [['✏️ Content', 'articles'], ['🤝 Pipeline', 'opportunities']] as const) {
  test(`${name}: a folder that cannot be read still leaves the picker to choose another`, async ({ page }) => {
    const folder = (n: string, isCurrent: boolean) => ({ name: n, path: `/x/${n}`, branch: n, isCurrent })
    // this test server has folders switched off
    await page.route('**/api/config', async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), disableWorktrees: false } }))
    await page.route('**/api/worktrees', (r) => r.fulfill({ json: [folder('main', true), folder('w1', false)] }))
    await page.route(`**/api/${api}**`, (r) => r.fulfill({ status: 500, json: { error: 'x' } }))
    await openPage(page, 'board')
    await page.getByRole('button', { name, exact: true }).click()
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Worktree' })).toBeVisible()
  })
}

test('another folder on Content: the old cards are gone before the new ones arrive', async ({ page }) => {
  const folder = (n: string, isCurrent: boolean) => ({ name: n, path: `/x/${n}`, branch: n, isCurrent })
  await page.route('**/api/config', async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), disableWorktrees: false } }))
  await page.route('**/api/worktrees', (r) => r.fulfill({ json: [folder('main', true), folder('w1', false)] }))
  let arrive = () => {}
  const wait = new Promise<void>((r) => (arrive = r))
  await page.route('**/api/articles**', async (r) => {
    const second = r.request().url().includes('w1')
    if (second) await wait
    const title = second ? 'New card' : 'Old card'
    await r.fulfill({ json: [{ id: 'a', path: '/x/a.md', title, status: 'idea', tags: [], rank: 1, content: '' }] })
  })
  await openPage(page, 'board')
  await page.getByRole('button', { name: '✏️ Content', exact: true }).click()
  await expect(page.getByText('Old card')).toBeVisible()
  await page.getByRole('combobox', { name: 'Worktree' }).selectOption('/x/w1')
  await expect(page.getByText('Loading...')).toBeVisible()
  await expect(page.getByText('Old card')).toHaveCount(0)
  arrive()
  await expect(page.getByText('New card')).toBeVisible()
})

test('a check that fails says so, until the next one works', async ({ page }) => {
  await openPage(page, 'replies')
  await page.route('**/api/replies/check', (r) => r.fulfill({ status: 500, json: { error: 'x' } }))
  const check = page.getByRole('button', { name: 'Check now' })
  await check.click()
  await expect(page.getByText('The check did not finish')).toBeVisible()
  await page.unroute('**/api/replies/check')
  await check.click()
  await expect(page.getByText('The check did not finish')).toHaveCount(0)
})
