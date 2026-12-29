/**
 * @file p1909-tap-hides-call-controls.spec.ts
 * @description P1909: on a phone, a tap on the call's pictures hides the controls and the next one brings them back. Real
 * touches on the gate fixture (the real call column over fake people); what happens during the call is sent to it
 * (use-fixture-events.ts). One test per condition of the spec's sections 3 and 4, at the founder's phone's size and at 320 px.
 */
import { test, expect, type Page } from '@playwright/test';

const PHONES = [[360, 643], [320, 568]] as const;
const TWO = 'phase=cards-down&kind=dm&video=1&clarify=1';
const FIVE = 'phase=cards-down&tiles=5&video=1';

const column = (page: Page) => page.getByTestId('call-column');
const expectHidden = async (page: Page) => {
  await expect(column(page)).toHaveAttribute('data-controls', 'hidden');
  for (const id of ['call-minimise', 'call-people', 'call-controls-bar', 'call-request-to-listen']) await expect(page.getByTestId(id), id).toBeHidden();
};
const expectShown = async (page: Page, timeout = 2_000) => {
  await expect(column(page)).toHaveAttribute('data-controls', 'shown', { timeout });
  for (const id of ['call-minimise', 'call-people', 'call-controls-bar']) await expect(page.getByTestId(id), id).toBeVisible();
};

async function open(page: Page, query: string) {
  await page.goto(`/tree/_gate/listening-game?${query}`);
  await expect(page.getByTestId('call-stage-viewport').or(page.getByTestId('call-remote')).or(page.getByTestId('call-share-stage')).first()).toBeVisible();
  await expect(column(page)).toHaveAttribute('data-controls', 'shown');
}

/** The middle of the stage, left of the small picture and clear of names, marks and arrows. */
async function middle(page: Page) {
  const box = (await page.locator('main').boundingBox())!;
  return { x: box.x + box.width * 0.4, y: box.y + box.height * 0.55 };
}
async function tap(page: Page) {
  const { x, y } = await middle(page);
  await page.touchscreen.tap(x, y);
}
const happens = (page: Page, detail: Record<string, unknown>) => page.evaluate((d) => { window.dispatchEvent(new CustomEvent('fixture-call', { detail: d })); }, detail);

async function hide(page: Page) {
  await tap(page);
  await expectHidden(page);
}
/** A tap that must do nothing: given the time a hide would take, the controls are still there. */
async function expectTapDoesNothing(page: Page) {
  await tap(page);
  await page.waitForTimeout(250);
  await expect(column(page)).toHaveAttribute('data-controls', 'shown');
}

type Point = { x: number; y: number };
/** Fingers down, moved in steps, and up again, as the browser itself hears them. */
async function fingers(page: Page, paths: [Point, Point][], { hold = 0 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const at = (t: number) => paths.map(([a, b], id) => ({ id, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  for (const t of [0.25, 0.5, 0.75, 1]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(t) });
  if (hold) await page.waitForTimeout(hold);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(250);
}

const answer = (page: Page, rpc: string, body: unknown) => page.route(`**/rest/v1/rpc/${rpc}`, (route) => route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } }));
const round = (id: string) => ({ profile_id: id, name: 'Test Guest', avatar_url: '', avatar_color: '', has_pledged: false, requested_at: '2030-01-01T00:00:00Z' });
const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

/** Section 3 as P1957 changed it: what is said over the picture while the controls stay hidden. `stays`: what is on the screen. */
const SAID: { name: string; query?: string; before?: (page: Page) => Promise<unknown>; event: Record<string, unknown>; stays?: string }[] = [
  { name: 'the microphone is lost', event: { call: { micLost: true } }, stays: '[data-testid="chat-call-mic-again"]' },
  { name: 'the sound is blocked', event: { call: { audioBlocked: true } }, stays: '[data-testid="chat-call-sound"]' },
  { name: 'the camera could not be opened', event: { call: { cameraError: true } }, stays: '[data-testid="call-said"] [role="alert"]' },
  { name: 'the camera could not be sent', event: { call: { cameraError: true, cameraSendFailed: true } }, stays: '[data-testid="call-said"] [role="alert"]' },
  { name: 'a chosen device could not be used', event: { call: { deviceError: 'mic' } }, stays: '[data-testid="call-said"] [role="alert"]' },
  { name: 'the shared screen failed', event: { call: { shareRefused: true } }, stays: '[data-testid="call-share-refused"]' },
  { name: 'the transcript has a problem', query: `${TWO}&mark=1`, event: { capture: { micLost: true } }, stays: '[data-testid="call-activity-toggle"][data-warn]' },
  { name: 'the call is about to end (plan)', before: (p) => answer(p, 'chat_call_plan_state', { host_limited: true, is_host: true, ends_at: inMinutes(5) }), event: { plan: true }, stays: '[data-testid="call-plan-banner"]' },
  { name: 'the call is about to end, for a guest (P1892)', before: (p) => answer(p, 'chat_call_plan_state', { host_limited: false, is_host: false, ends_at: inMinutes(4) }), event: { plan: true }, stays: '[data-testid="call-plan-banner"]' },
  // Its card is drawn by the app over the call (PlanUsageWarning.tsx), not by the call screen, so nothing stays here.
  { name: 'the month is nearly used up (plan)', before: (p) => answer(p, 'my_plan', { plan: 'free', enforced: true, mirror_used: 45, mirror_limit: 50, mirror_unlimited: false }), event: { usage: true } },
  { name: 'recording starts', event: { recording: true }, stays: '[data-testid="call-activity-labels"]' },
  { name: 'someone else starts transcribing', event: { recordingIds: ['user-id-2'] }, stays: '[data-testid="call-live-session"]' },
];

/** Section 4: while it lasts nothing hides, and when it begins the controls come back, unless it asks nothing of you (P1957). */
const NEEDS: { name: string; query?: string; before?: (page: Page) => Promise<unknown>; event: Record<string, unknown>; asksNothing?: boolean }[] = [
  { name: 'your own request is open', event: { phase: 'asked' } },
  { name: 'your own round runs', event: { phase: 'active-round' } },
  { name: 'someone asks you', query: `${TWO}&viewer=user-id-2`, event: { phase: 'incoming-request' } },
  { name: 'two others are in a round', query: 'phase=cards-down&tiles=4&video=1&viewer=user-id-3', event: { phase: 'others' }, asksNothing: true },
  { name: 'the choice before a request is open', event: { phase: 'drafting' } },
  { name: 'a finished round\'s result is on the screen', event: { over: true } },
  { name: 'someone waits to be let in', query: FIVE, before: (p) => answer(p, 'circle_waiting', [round('user-id-90')]), event: { waiting: true } },
  { name: 'the call reconnects', event: { call: { status: 'reconnecting' } }, asksNothing: true },
  { name: 'another call rings', event: { incoming: true } },
  { name: 'no picture is left on the stage', event: { people: { 'user-id-1': { camera: false }, 'user-id-2': { camera: false } } }, asksNothing: true },
  { name: 'only a shared screen that still loads is there', query: 'phase=cards-down&kind=dm&share=them', event: { people: {} } },
];

for (const [width, height] of PHONES) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

    test('a tap hides the controls and the picture uses the space; the next brings all back in the same places', async ({ page }) => {
      await open(page, `${TWO}&muted=1&mark=1`);
      const ids = ['call-minimise', 'call-people', 'call-request-to-listen', 'call-controls-bar', 'call-self-view', 'call-duo'];
      const places = () => Promise.all(ids.map(async (id) => [id, await page.getByTestId(id).boundingBox()]));
      const before = await places();
      const self = (await page.getByTestId('call-self-view').boundingBox())!;
      await hide(page);
      const stage = (await page.getByTestId('call-duo').boundingBox())!;
      expect(stage.y).toBeLessThanOrEqual(8);
      expect(stage.y + stage.height).toBeGreaterThanOrEqual(height - 8);
      const lower = (await page.getByTestId('call-self-view').boundingBox())!;
      expect(lower.y).toBeGreaterThan(self.y + 100);
      expect(lower.y + lower.height).toBeLessThanOrEqual(height);
      await tap(page);
      await expectShown(page);
      expect(await places()).toEqual(before);
    });

    test('nothing happens by itself in two minutes, in either state', async ({ page }) => {
      await page.clock.install();
      await open(page, TWO);
      await page.clock.runFor(120_000);
      await expectShown(page);
      await tap(page);
      await page.clock.runFor(500);
      await expectHidden(page);
      await page.clock.runFor(120_000);
      await expectHidden(page);
    });

    test('hidden, the signs stay: muted on page 2, transcribed, someone else transcribes, recorded', async ({ page }) => {
      await test.step('a group: your own mark is on your picture on page 1 and at the top on page 2', async () => {
        await open(page, `${FIVE}&muted=1&mark=1`);
        await hide(page);
        await expect(page.locator('[data-local="true"]').getByTestId('call-tile-muted')).toBeVisible();
        await expect(page.getByTestId('call-own-muted')).toHaveCount(0);
        await expect(page.getByTestId('call-activity-toggle')).toBeInViewport({ ratio: 1 });
        await page.getByTestId('meeting-page-next').tap();
        await expectHidden(page);
        await expect(page.getByTestId('call-own-muted')).toBeInViewport({ ratio: 1 });
        const mark = (await page.getByTestId('call-own-muted').boundingBox())!;
        expect((await page.getByTestId('call-own-muted').locator('> span').boundingBox())!.height, 'P1957: as small as the transcribing mark').toBe(20);
        const wave = (await page.getByTestId('call-activity-toggle').boundingBox())!;
        expect(mark.x + mark.width).toBeLessThanOrEqual(wave.x);
      });
      await test.step('with a shared screen', async () => {
        await open(page, 'phase=cards-down&tiles=3&share=screen&muted=1&mark=1');
        await hide(page);
        await expect(page.locator('[data-local="true"]').getByTestId('call-tile-muted')).toBeInViewport({ ratio: 1 });
      });
      await test.step('one-on-one without listening: both people\'s marks, and your own at the top without a camera', async () => {
        await open(page, 'phase=cards-down&kind=dm&video=1&game=off&bars=1&muted=1');
        await tap(page);
        await expect(column(page)).toHaveAttribute('data-controls', 'hidden');
        await expect(page.getByTestId('call-self-view').getByTestId('call-tile-muted')).toBeInViewport({ ratio: 1 });
        await expect(page.getByTestId('call-tile-muted')).toHaveCount(2);
        await happens(page, { people: { 'user-id-1': { camera: false } } });
        await expect(page.getByTestId('call-own-muted')).toBeInViewport({ ratio: 1 });
      });
      await test.step('someone else transcribes and the call is recorded: both lines whole, apart from each other', async () => {
        await open(page, `${TWO}&other=1&recording=1&muted=1`);
        await hide(page);
        const line = page.getByTestId('call-live-session');
        await expect(line).toBeInViewport({ ratio: 1 });
        await expect(line.getByRole('button')).toBeInViewport({ ratio: 1 });
        const label = page.getByTestId('call-activity-labels');
        await expect(label).toBeInViewport({ ratio: 1 });
        await expect(label.getByRole('button')).toBeInViewport({ ratio: 1 });
        const [a, b] = [(await line.boundingBox())!, (await label.boundingBox())!];
        expect(a.y).toBeLessThanOrEqual(12);
        expect(b.y - (a.y + a.height)).toBeGreaterThanOrEqual(7);
      });
      await test.step('transcribed and recorded: the label stands under the mark', async () => {
        await open(page, `${TWO}&mark=1&recording=1`);
        await hide(page);
        const mark = (await page.getByTestId('call-activity-toggle').boundingBox())!;
        const label = (await page.getByTestId('call-activity-labels').boundingBox())!;
        expect(label.y).toBeGreaterThanOrEqual(mark.y + mark.height);
      });
    });

    test('hidden, a tap on the transcribing mark brings the controls back and opens nothing', async ({ page }) => {
      await open(page, `${TWO}&mark=1`);
      await hide(page);
      await expect(page.getByTestId('call-activity-toggle')).toHaveAccessibleName(/Show controls$/);
      await page.getByTestId('call-activity-toggle').tap();
      await expectShown(page);
      await expect(page.getByTestId('call-activity-toggle')).toHaveAttribute('aria-expanded', 'false');
    });

    test('P1957: a connection that goes weak and recovers, again and again, moves nothing and brings nothing back', async ({ page }) => {
      await page.clock.install();
      await open(page, `${TWO}&mark=1`);
      const quality = (q: string) => happens(page, { people: { 'user-id-1': { quality: q }, 'user-id-2': { quality: q } } });
      const bars = page.locator('[data-testid="call-tile"]:not([data-local])').getByTestId('connection-bars');
      const ids = ['call-duo', 'call-self-view', 'call-activity-toggle'];
      const places = () => Promise.all(ids.map(async (id) => [id, await page.getByTestId(id).boundingBox()]));
      for (const hidden of [false, true]) {
        await quality('good');
        if (hidden) {
          await tap(page);
          await page.clock.runFor(500);
          await expectHidden(page);
        }
        const before = await places();
        for (const q of ['poor', 'good', 'lost', 'good', 'poor']) {
          await quality(q);
          await page.clock.runFor(8_000); // longer than the six seconds after which the line of P1862 appeared and went
          await expect(bars).toHaveAttribute('data-quality', q);
          await expect(column(page)).toHaveAttribute('data-controls', hidden ? 'hidden' : 'shown');
          expect(await places(), `${hidden ? 'hidden' : 'shown'}, ${q}`).toEqual(before);
        }
      }
    });

    test('P1957: hidden, the transcribing mark is drawn as tall as the check mark, level with it, and is pressed as easily', async ({ page }) => {
      await open(page, `${TWO}&mark=1`);
      const mark = page.getByTestId('call-activity-toggle');
      const drawn = page.getByTestId('call-activity-drawn');
      const shown = (await drawn.boundingBox())!;
      expect(shown.height, 'between the 44 px buttons it keeps their height').toBe(44);
      for (const warn of [false, true]) {
        if (warn) await happens(page, { capture: { micLost: true } });
        await hide(page);
        const check = (await page.locator('[data-testid="call-tile"]:not([data-local]) [data-testid="tile-opt-in-corner"]').boundingBox())!;
        const pill = (await drawn.boundingBox())!;
        expect([pill.y, pill.height]).toEqual([check.y, check.height]);
        expect(pill.x).toBeGreaterThan(check.x + check.width);
        expect(pill.x + pill.width).toBeLessThanOrEqual(width);
        const reach = (await mark.boundingBox())!;
        expect(Math.min(reach.width, reach.height)).toBeGreaterThanOrEqual(44);
        for (const off of [-20, 20]) {
          await page.touchscreen.tap(pill.x + pill.width / 2, pill.y + pill.height / 2 + off);
          await expectShown(page);
          await hide(page);
        }
        await tap(page);
        await expectShown(page);
      }
    });

    for (const { name, query = TWO, before, event, stays } of SAID) {
      test(`section 3, said over the picture and nothing comes back: ${name}`, async ({ page }) => {
        await before?.(page);
        await open(page, query);
        await hide(page);
        const places = () => Promise.all(['call-duo', 'call-self-view'].map((id) => page.getByTestId(id).boundingBox()));
        const was = await places();
        await happens(page, event);
        if (stays) await expect(page.locator(stays)).toBeInViewport({ ratio: 1 });
        await page.waitForTimeout(600);
        await expectHidden(page);
        expect(await places(), 'the pictures did not move').toEqual(was);
        await tap(page);
        await expectShown(page);
        if (stays) await expect(page.locator(stays)).toBeVisible();
      });
    }

    test('hidden, a button in a line over the picture keeps clear of the screen\'s edge', async ({ page }) => {
      await open(page, TWO);
      await happens(page, { call: { micLost: true } });
      await hide(page);
      const again = (await page.getByTestId('chat-call-mic-again').boundingBox())!;
      expect(again.y + again.height).toBeLessThanOrEqual(height - 8);
    });

    test('section 3, said over the picture: the other person of a one-on-one left', async ({ page }) => {
      await open(page, TWO);
      await hide(page);
      await happens(page, { message: 'Test Listener left the call.', people: { 'user-id-2': { gone: true } } });
      await page.waitForTimeout(600);
      await expectHidden(page);
      await expect(page.getByTestId('call-screen-message')).toBeVisible();
    });

    test('a short notice that needs no answer brings nothing back', async ({ page }) => {
      await open(page, `${FIVE}&muted=1`);
      await hide(page);
      await happens(page, { capture: { barVisible: true, phase: 'capturing' } });
      await expect(page.getByTestId('call-activity-toggle')).toBeVisible();
      await expectHidden(page);
      await happens(page, { unread: 1 });
      await expect(page.getByTestId('call-chat-notice')).toBeVisible();
      await expectHidden(page);
      // Who is there when you come in is not news: the call notes it two seconds in (use-people-notices.ts), and only then says who left.
      await page.waitForTimeout(2_200);
      await happens(page, { people: { 'user-id-3': { gone: true } } });
      await expect(page.getByTestId('call-people-notice')).toBeVisible();
      await expectHidden(page);
    });

    for (const { name, query = TWO, before, event, asksNothing } of NEEDS) {
      test(`section 4, nothing hides while: ${name}`, async ({ page }) => {
        await before?.(page);
        await open(page, query);
        if (!query.includes('share=them')) {
          await hide(page);
          await happens(page, event);
          if (asksNothing) {
            await page.waitForTimeout(600);
            await expectHidden(page);
            await tap(page);
          }
          await expect(column(page)).toHaveAttribute('data-controls', 'shown', { timeout: 2_000 });
        }
        await expect(page.getByTestId('call-controls-bar')).toBeVisible();
        await expectTapDoesNothing(page);
        await expect(page.getByTestId('call-hide-controls')).toHaveCount(0);
      });
    }

    test('P1957: messages one under the other, none over another or over the marks, and their buttons work while hidden', async ({ page }) => {
      await answer(page, 'chat_call_plan_state', { host_limited: true, is_host: true, ends_at: inMinutes(5) });
      await open(page, `${TWO}&mark=1`);
      await hide(page);
      await happens(page, { plan: true, unread: 1, recording: true, call: { micLost: true, audioBlocked: true } });
      await expect(page.getByTestId('call-plan-upgrade')).toBeInViewport({ ratio: 1 });
      const boxes = [];
      for (const id of ['call-activity-drawn', 'call-activity-labels', 'call-plan-banner', 'chat-call-mic-again', 'chat-call-sound', 'call-chat-notice']) {
        await expect(page.getByTestId(id), id).toBeVisible();
        boxes.push({ id, ...(await page.getByTestId(id).boundingBox())! });
      }
      for (const [i, b] of boxes.entries()) if (i > 0) expect(b.y, `${b.id} under ${boxes[i - 1].id}`).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height);
      await page.getByRole('button', { name: 'Turn on sound' }).tap();
      await page.getByTestId('chat-call-mic-again').tap();
      await page.waitForTimeout(300);
      await expectHidden(page);
    });

    test('P1957: a message does not cover the line that the other person left', async ({ page }) => {
      for (const join of [false, true]) {
        await open(page, TWO);
        await hide(page);
        await happens(page, { message: 'Test Listener left the call.', people: { 'user-id-2': { gone: true } }, call: { micLost: true }, ...(join && { recordingIds: ['user-id-2'] }) });
        const left = page.getByTestId('call-screen-message');
        await expect(left).toBeInViewport({ ratio: 1 });
        const said = (await page.getByTestId('call-said').boundingBox())!;
        expect((await left.boundingBox())!.y).toBeGreaterThanOrEqual(said.y + said.height);
      }
    });

    test('P1957: reconnecting is said beside the marks while the controls are hidden', async ({ page }) => {
      await open(page, `${TWO}&mark=1`);
      await hide(page);
      await expect(page.getByTestId('call-lost-mark')).toHaveCount(0);
      // The engine lets go of everyone else until you are back.
      await happens(page, { call: { status: 'reconnecting' }, people: { 'user-id-2': { gone: true } } });
      await expect(page.getByTestId('call-lost-mark')).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('call-lost-mark')).toHaveText('Reconnecting…');
      await happens(page, { call: { status: 'in-call' }, people: {} });
      await expect(page.getByTestId('call-lost-mark')).toHaveCount(0);
      await expectHidden(page);
      await expect(page.getByTestId('call-duo')).toBeVisible();
    });

    test('section 4: a finished round\'s result stays until it is closed, then a tap hides again', async ({ page }) => {
      await open(page, TWO);
      await happens(page, { over: true });
      await expect(page.getByTestId('call-hide-controls')).toHaveCount(0);
      await expectTapDoesNothing(page);
      const result = page.locator('[data-testid="next-step"][data-step="round"]');
      await expect(result).toBeVisible();
      await result.getByRole('button', { name: 'Close', exact: true }).tap();
      await expect(result).toHaveCount(0);
      await hide(page);
    });

    test('section 4: the tap that closes the Call activity list only closes it', async ({ page }) => {
      await open(page, `${TWO}&mark=1`);
      await page.getByTestId('call-activity-toggle').tap();
      await expect(page.getByTestId('call-activity-list')).toBeVisible();
      await expect(page.getByTestId('call-hide-controls')).toHaveCount(0);
      await tap(page);
      await expect(page.getByTestId('call-activity-list')).toBeHidden();
      await expectShown(page);
      await hide(page);
    });

    test('section 4: the tap above the More sheet hides nothing', async ({ page }) => {
      await open(page, TWO);
      await page.getByTestId('call-more').tap();
      await expect(page.getByRole('dialog').first()).toBeVisible();
      const box = (await page.locator('main').boundingBox())!;
      await page.touchscreen.tap(box.x + box.width * 0.3, box.y + 70);
      await page.waitForTimeout(250);
      await expect(column(page)).toHaveAttribute('data-controls', 'shown');
    });

    test('section 4: the principle, opened from the mark on your picture, brings the controls back', async ({ page }) => {
      await open(page, TWO);
      await hide(page);
      await page.getByTestId('call-self-view').getByRole('button').first().tap();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(column(page)).toHaveAttribute('data-controls', 'shown');
    });

    test('section 4: Stop asks its question, and the controls are back', async ({ page }) => {
      await open(page, `${TWO}&recording=1`);
      await hide(page);
      await page.getByTestId('call-recording-stop').tap();
      await expect(page.getByTestId('record-stop-dialog')).toBeVisible();
      await expect(column(page)).toHaveAttribute('data-controls', 'shown');
    });

    test('section 4: the shared screen\'s own full view brings the controls back, and a tap in it hides nothing', async ({ page }) => {
      await open(page, 'phase=cards-down&tiles=3&share=screen');
      await hide(page);
      await page.getByTestId('call-share-open').tap();
      const full = page.getByTestId('call-share-fullscreen');
      await expect(full).toBeVisible();
      await expect(column(page)).toHaveAttribute('data-controls', 'shown');
      await page.touchscreen.tap(width / 2, height / 2);
      await page.waitForTimeout(250);
      await expect(column(page)).toHaveAttribute('data-controls', 'shown');
      await page.getByTestId('call-share-back').tap();
      await expect(full).toHaveCount(0);
      await expectShown(page);
    });

    test('section 4: "Are you still there?"', async ({ page }) => {
      await page.clock.install();
      await open(page, TWO);
      await tap(page);
      await page.clock.runFor(500);
      await expectHidden(page);
      await happens(page, { stillThere: true });
      await page.clock.runFor(19 * 60_000);
      await expectHidden(page);
      await page.clock.runFor(61_000);
      await expect(page.getByTestId('alone-check')).toBeVisible();
      await expect(column(page)).toHaveAttribute('data-controls', 'shown');
    });

    /** Fingers that are not a tap. `shows`: the group's page they leave it on. */
    const NOT_TAPS: { name: string; paths: (p: Point) => [Point, Point][]; hold?: number; shows?: string }[] = [
      { name: 'a swipe that turns the page', paths: ({ x, y }) => [[{ x: x + 60, y }, { x: x - 60, y }]], shows: 'Page 2 of 2' },
      { name: 'a swipe too short to turn it', paths: ({ x, y }) => [[{ x, y }, { x: x - 14, y }]] },
      { name: 'a long press', paths: (p) => [[p, p]], hold: 700 },
      { name: 'two fingers at once', paths: ({ x, y }) => [[{ x, y }, { x, y }], [{ x: x + 60, y }, { x: x + 60, y }]] },
      { name: 'a pinch', paths: ({ x, y }) => [[{ x, y }, { x: x - 40, y }], [{ x: x + 40, y }, { x: x + 80, y }]] },
    ];
    for (const { name, paths, hold, shows = 'Page 1 of 2' } of NOT_TAPS) {
      test(`not a tap: ${name}`, async ({ page }) => {
        await open(page, FIVE);
        await fingers(page, paths(await middle(page)), { hold });
        await expect(page.getByTestId('meeting-page-indicator')).toHaveText(shows);
        await expect(column(page)).toHaveAttribute('data-controls', 'shown');
      });
    }

    test('a tap that trembles a little does hide', async ({ page }) => {
      await open(page, FIVE);
      const { x, y } = await middle(page);
      await fingers(page, [[{ x, y }, { x: x + 4, y: y + 3 }]]);
      await expectHidden(page);
    });

    test('a shared screen with every camera off: a tap hides, a pinch does not', async ({ page }) => {
      await open(page, 'phase=cards-down&tiles=3&share=screen');
      const box = (await page.getByTestId('call-share').boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await fingers(page, [[{ x: x - 10, y }, { x: x - 60, y }], [{ x: x + 10, y }, { x: x + 60, y }]]);
      await expect(column(page)).toHaveAttribute('data-controls', 'shown');
      await page.reload();
      await hide(page);
    });

    test('what can be pressed on the pictures keeps its own press', async ({ page }) => {
      await open(page, FIVE);
      await page.getByTestId('meeting-page-next').tap();
      await expect(page.getByTestId('meeting-page-indicator')).toHaveText('Page 2 of 2');
      await expectShown(page);
      // An arrow with no page after it is off: it does nothing.
      const off = (await page.getByTestId('meeting-page-next').boundingBox())!;
      await page.touchscreen.tap(off.x + off.width / 2, off.y + off.height / 2);
      await page.waitForTimeout(250);
      await expectShown(page);
      // Hidden, the pager still turns and the controls stay hidden.
      await hide(page);
      await page.getByTestId('meeting-page-prev').tap();
      await expect(page.getByTestId('meeting-page-indicator')).toHaveText('Page 1 of 2');
      await expectHidden(page);
    });

    test('the tap that brings the buttons back never presses the one that comes under the finger', async ({ page }) => {
      await open(page, 'phase=cards-down&kind=dm&video=1');
      const ask = (await page.getByTestId('call-request-to-listen').boundingBox())!;
      const spot = [ask.x + ask.width / 2, ask.y + ask.height / 2] as const;
      await hide(page);
      await page.touchscreen.tap(...spot);
      await expectShown(page);
      await page.waitForTimeout(400);
      const button = page.getByTestId('call-request-to-listen');
      await expect(button).toBeVisible();
      await expect(button).not.toBeFocused(); // a press of it takes the focus (RoomAskPair.tsx)
      // The same spot, now that the button is there, does press it.
      await page.touchscreen.tap(...spot);
      await expect(button).toBeFocused();
    });

    test('keyboard and screen reader: one button, no hidden control within reach, the focus never lost', async ({ page }) => {
      await open(page, `${TWO}&mark=1`);
      const button = page.getByTestId('call-hide-controls');
      await expect(page.getByRole('button', { name: 'Hide controls' })).toHaveCount(1);
      // A finger's tap moves the focus off More by itself, before anything hides: it must not end on something not drawn.
      await page.getByTestId('call-more').focus();
      await hide(page);
      expect(await page.evaluate(() => document.activeElement?.checkVisibility() ?? true)).toBe(true);
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement?.checkVisibility() ?? true)).toBe(true);
      await tap(page);
      await expectShown(page);
      // A screen reader presses the button and can leave the keyboard's focus where it was.
      await page.getByTestId('call-more').focus();
      await button.evaluate((el) => (el as HTMLElement).click());
      await expectHidden(page);
      await expect(button).toBeFocused();
      await expect(button).toHaveAccessibleName('Show controls');
      // Not in the browser's accessibility tree either: getByRole reads what a screen reader is given.
      for (const name of [/^Minimise$/, /^More/, /^Leave/, /in call/, /^Request to listen$/, /^Clarify$/]) await expect(page.getByRole('button', { name })).toHaveCount(0);
      const reached = new Set<string>();
      for (let i = 0; i < 12; i += 1) {
        await page.keyboard.press('Tab');
        reached.add(await page.evaluate(() => {
          const el = document.activeElement;
          if (!el || el === document.body) return 'page';
          const b = el.getBoundingClientRect();
          return `${el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.tagName}:${b.width > 0 && (el as HTMLElement).checkVisibility() ? 'drawn' : 'NOT DRAWN'}`;
        }));
      }
      expect([...reached].filter((r) => r.endsWith('NOT DRAWN'))).toEqual([]);
      expect([...reached]).toContain('call-hide-controls:drawn');
      expect([...reached].some((r) => r.startsWith('call-minimise') || r.startsWith('call-more'))).toBe(false);
      await button.focus();
      await page.keyboard.press('Enter');
      await expectShown(page);
      await expect(button).toBeFocused();
      await expect(button).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Enter');
      await expectHidden(page);
      await page.keyboard.press('Tab');
      await page.keyboard.press('Escape');
      await expectShown(page);
      await expect(button).toBeFocused();
    });
  });
}

test.describe('held sideways', () => {
  test.use({ viewport: { width: 740, height: 340 }, hasTouch: true, isMobile: true });
  for (const mark of ['', '&mark=1']) {
    test(`the shared screen's full view opens with a recording on${mark && ' and the transcribing mark'}, hidden and shown`, async ({ page }) => {
      await open(page, `phase=cards-down&tiles=3&share=screen&recording=1${mark}`);
      for (const state of ['shown', 'hidden']) {
        if (state === 'hidden') { await tap(page); await expect(column(page)).toHaveAttribute('data-controls', 'hidden'); }
        const at = (await page.getByTestId('call-share-open').boundingBox())!;
        await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
        await expect(page.getByTestId('call-share-fullscreen'), state).toBeVisible();
        await page.getByTestId('call-share-back').tap();
        await expect(page.getByTestId('call-share-fullscreen')).toHaveCount(0);
      }
    });
  }
});

test.describe('the page\'s full screen on Android', () => {
  const ANDROID = 'Mozilla/5.0 (Linux; Android 15; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  test.use({ viewport: { width: 360, height: 643 }, hasTouch: true, isMobile: true });

  /** Stands in for the browser: notes what was asked for and lets a test end it from outside, as Back does. */
  async function pretend(page: Page, { refuse = false, late = 0 } = {}) {
    await page.addInitScript(({ no, wait }) => {
      const w = window as unknown as { asked: string[]; back: () => void };
      let now: Element | null = null;
      w.asked = [];
      const set = (el: Element | null) => { now = el; document.dispatchEvent(new Event('fullscreenchange')); };
      Object.defineProperty(Document.prototype, 'fullscreenEnabled', { configurable: true, get: () => true });
      Object.defineProperty(Document.prototype, 'fullscreenElement', { configurable: true, get: () => now });
      Element.prototype.requestFullscreen = function ask(this: Element) { w.asked.push(`in:${this.tagName}`); if (no) return Promise.reject(new TypeError('refused')); if (wait) return new Promise<void>((done) => { setTimeout(() => { set(this); done(); }, wait); }); set(this); return Promise.resolve(); };
      Document.prototype.exitFullscreen = () => { w.asked.push('out'); set(null); return Promise.resolve(); };
      w.back = () => set(null);
    }, { no: refuse, wait: late });
  }
  const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked: string[] }).asked);

  test.describe('in the browser', () => {
    test.use({ userAgent: ANDROID });
    test('hiding asks for it for the whole page; it ends when the controls come back, by a tap or by themselves', async ({ page }) => {
      await pretend(page);
      await open(page, TWO);
      await hide(page);
      expect(await asked(page)).toEqual(['in:HTML']);
      await tap(page);
      await expectShown(page);
      expect(await asked(page)).toEqual(['in:HTML', 'out']);
      await hide(page);
      await happens(page, { incoming: true });
      await expectShown(page);
      expect(await asked(page)).toEqual(['in:HTML', 'out', 'in:HTML', 'out']);
    });
    test('Back brings the controls back', async ({ page }) => {
      await pretend(page);
      await open(page, TWO);
      await hide(page);
      await page.evaluate(() => (window as unknown as { back: () => void }).back());
      await expectShown(page);
      expect(await asked(page)).toEqual(['in:HTML']);
    });
    test('granted late, after the controls came back: it ends at once', async ({ page }) => {
      await pretend(page, { late: 700 });
      await open(page, TWO);
      await hide(page);
      await tap(page);
      await expectShown(page);
      await expect.poll(() => asked(page)).toEqual(['in:HTML', 'out']);
    });
    test('hidden, shown and hidden again before it was granted: the first answer does not end the second', async ({ page }) => {
      await pretend(page, { late: 1_500 });
      await open(page, TWO);
      await hide(page);
      await tap(page);
      await expectShown(page);
      await hide(page);
      expect(await asked(page)).toEqual(['in:HTML', 'in:HTML']);
      await page.waitForTimeout(2_500);
      await expectHidden(page);
      expect(await asked(page)).toEqual(['in:HTML', 'in:HTML']);
    });
    test('refused: only the controls hide', async ({ page }) => {
      await pretend(page, { refuse: true });
      await open(page, TWO);
      await hide(page);
      await page.waitForTimeout(300);
      await expectHidden(page);
    });
    test('not in the store app', async ({ page }) => {
      await pretend(page);
      await page.addInitScript(() => sessionStorage.setItem('cp_store_app', JSON.stringify({ shell: 'capacitor', version: null })));
      await open(page, TWO);
      await hide(page);
      expect(await asked(page)).toEqual([]);
    });
  });
  test.describe('on an iPhone', () => {
    test.use({ userAgent: IPHONE });
    test('it is never asked for', async ({ page }) => {
      await pretend(page);
      await open(page, TWO);
      await hide(page);
      expect(await asked(page)).toEqual([]);
    });
  });
});

for (const [name, viewport] of [['a desktop', { width: 1280, height: 720 }], ['a narrow window with a mouse', { width: 360, height: 643 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport, hasTouch: false, isMobile: false });
    test('a click on the picture does nothing, and there is no button for it', async ({ page }) => {
      await open(page, TWO);
      const { x, y } = await middle(page);
      await page.mouse.click(x, y);
      await page.waitForTimeout(250);
      await expect(column(page)).toHaveAttribute('data-controls', 'shown');
      await expect(page.getByTestId('call-controls-bar')).toBeVisible();
      await expect(page.getByTestId('call-hide-controls')).toHaveCount(0);
    });
  });
}
