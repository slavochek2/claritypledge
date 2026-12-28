/** P1908: what a person in a call with breakout rooms does and sees, for the live suites. */
import { expect, type Page } from '@playwright/test';

/** The top bar's name of the place this page is in: the room, or "Breakout rooms" in the main call. */
export const place = (p: Page) => p.getByTestId('call-rooms-name');
/** The time left there. */
export const left = (p: Page) => p.getByTestId('call-rooms-left');
export const inRoom = (p: Page, name: string) => expect(place(p)).toHaveText(name, { timeout: 30_000 });

/** The list of rooms, from the top bar, as anyone opens it. */
export async function openRooms(p: Page) {
  if (await p.getByTestId('breakout-open').isVisible()) return;
  await p.getByTestId('call-rooms').click();
  await expect(p.getByTestId('breakout-open')).toBeVisible();
}
/** Presses Join on the room with this number (from 0). */
export async function joinRoom(p: Page, room: number) {
  await openRooms(p);
  await p.getByTestId('breakout-room').nth(room).getByTestId('breakout-room-join').click();
}
export async function goBack(p: Page) {
  await openRooms(p);
  await p.getByTestId('breakout-return').click();
  await inRoom(p, 'Breakout rooms');
}

/** The call's chat, or the thread in its place: each has its own close button. */
const chatClose = (p: Page) => p.locator('[data-testid="call-chat-close"]:visible, [data-testid="call-thread-close"]:visible').first();
export async function closeChat(p: Page) {
  if (await chatClose(p).isVisible()) await chatClose(p).click();
  await expect(chatClose(p)).toHaveCount(0);
}

/** Everything in the call's top bar stands on one line, inside the bar (beside an open panel), with nothing over anything else. */
export async function oneLine(p: Page, width: number) {
  const size = p.viewportSize();
  await p.setViewportSize({ width, height: 700 });
  await expect.poll(() => p.evaluate(() => window.innerWidth)).toBe(width);
  await p.waitForTimeout(400);
  const bar = await p.getByTestId('call-top-row').evaluate((row) => ({ left: row.getBoundingClientRect().left, right: row.getBoundingClientRect().right }));
  const boxes = await p.getByTestId('call-top-row').evaluate((row) => [...row.querySelectorAll('button, [role="img"], [data-testid="call-screen-status"]')]
    .map((el) => ({ what: el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.tagName, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 1 && r.height > 1)
    .map(({ what, r }) => ({ what, left: Math.round(r.left), right: Math.round(r.right), middle: Math.round(r.top + r.height / 2) }))
    .sort((a, b) => a.left - b.left));
  const said = JSON.stringify(boxes);
  expect(boxes.map((b) => b.what), said).toContain('call-rooms');
  boxes.forEach((b, i) => {
    expect(b.left, said).toBeGreaterThanOrEqual(Math.floor(bar.left));
    expect(b.right, said).toBeLessThanOrEqual(Math.ceil(bar.right));
    expect(Math.abs(b.middle - boxes[0].middle), said).toBeLessThanOrEqual(4);
    if (i) expect(b.left, said).toBeGreaterThanOrEqual(boxes[i - 1].right);
  });
  // The time is whole, inside its button.
  const [pill, time] = [await p.getByTestId('call-rooms').boundingBox(), await p.getByTestId('call-rooms-left').boundingBox()];
  expect(time!.x, said).toBeGreaterThanOrEqual(pill!.x);
  expect(time!.x + time!.width, said).toBeLessThanOrEqual(pill!.x + pill!.width);
  if (size) await p.setViewportSize(size);
}
