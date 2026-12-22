import type { Page } from '@playwright/test'

/** The menu's Day entry. On a phone the menu starts collapsed (P1883): the entry is then an icon titled "Day". */
export const dayLink = (page: Page) => page.locator('button').filter({ hasText: /^\W*Day$/u }).or(page.locator('button[title="Day"]')).first()

/** Collapse the menu if it is open. Call it after the page has loaded. */
export async function collapseMenu(page: Page) {
  const open = page.locator('button[title="Collapse sidebar"]')
  if (await open.isVisible()) await open.click()
}
