/**
 * @file p1835-viewport-heights.test.ts
 * @description P1835 CI guard. The real symptom (bottom buttons clipped while the phone toolbar shows) only
 * reproduces on a real phone (e2e/p1835-android-viewport.spec.ts, opt-in), so CI pins the causes instead:
 *   (1) no class string pairs h-screen with h-dvh (Tailwind emits .h-screen later, so 100vh wins);
 *   (2) the /live session wrapper and the shell size from dvh/parent, never h-screen;
 *   (3) the 280px drawer padding is only on drawer states; the idle split helpers keep their branches.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, resolve } from 'path';
import { CONTENT_LAYOUT, CONTENT_LAYOUT_ABOVE_DRAWER, CONTENT_LAYOUT_CENTERED, idleLayoutClass, idleZoneSizes } from '@/app/components/partners/live-mode-layout';

const SRC = resolve(__dirname, '..');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf-8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'tests' ? [] : sourceFiles(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });
}

describe('P1835: viewport heights on phones', () => {
  it('no class string pairs h-screen with h-dvh anywhere in src', () => {
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThan(100); // the walk found the tree
    const offenders = files.filter((f) => /['"`](?:[^'"`\n]*\s)?h-screen\s(?:[^'"`\n]*\s)?h-dvh\b|['"`](?:[^'"`\n]*\s)?h-dvh\s(?:[^'"`\n]*\s)?h-screen\b/.test(readFileSync(f, 'utf-8')));
    expect(offenders).toEqual([]);
  });

  it('shell uses h-dvh alone for /live and /chats', () => {
    expect(read('app/layouts/clarity-landing-layout.tsx')).toMatch(/isLivePage \|\| isChatHome \? 'h-dvh overflow-hidden'/);
  });

  it('/live session wrapper sizes from the shell, not 100vh', () => {
    const page = read('app/pages/clarity-live-page.tsx');
    expect(page).toMatch(/className="flex flex-col h-full min-h-0 overflow-hidden" data-testid="live-session-screen"/);
    expect(page).not.toMatch(/\bh-screen\b|calc\(100vh/);
  });

  it('free mode and the event meeting room do not use 100vh', () => {
    expect(read('app/components/partners/free-mode-view.tsx')).not.toMatch(/100vh/);
    expect(read('app/prototypes/events/components/EventMeetingRoom.tsx')).not.toMatch(/100vh/);
  });

  it('280px drawer padding only on the drawer variant', () => {
    expect(CONTENT_LAYOUT_ABOVE_DRAWER).toContain('pb-[calc(env(safe-area-inset-bottom)+280px)]');
    expect(CONTENT_LAYOUT).toContain('pb-[calc(env(safe-area-inset-bottom)+24px)]');
    expect(CONTENT_LAYOUT).not.toContain('280px');
    // the 4 drawer sites: RatingScreen, RatingScreenWithOptionalDrawer (when shown), UnderstandingScreen, idle via idleLayoutClass
    const view = read('app/components/partners/live-mode-view.tsx');
    expect(view.match(/className=\{CONTENT_LAYOUT_ABOVE_DRAWER\}/g)?.length).toBe(2);
    expect(view).toMatch(/className=\{showDrawer \? CONTENT_LAYOUT_ABOVE_DRAWER : CONTENT_LAYOUT\}/);
  });

  it('idleLayoutClass picks two-zone, drawer, content or centered', () => {
    expect(idleLayoutClass(true, true, true)).toBe('');
    expect(idleLayoutClass(false, false, true)).toBe(CONTENT_LAYOUT_ABOVE_DRAWER);
    expect(idleLayoutClass(false, true, false)).toBe(CONTENT_LAYOUT);
    expect(idleLayoutClass(false, false, false)).toBe(CONTENT_LAYOUT_CENTERED);
  });

  it('idle split gives the open story picker the rest of the screen', () => {
    expect(idleZoneSizes(false)).toEqual({ top: 'flex-[2]', bottom: 'flex-[3]' });
    expect(idleZoneSizes(true)).toEqual({ top: 'flex-none pt-4 group-has-[[data-story-search]:focus]/idle:hidden', bottom: 'flex-1 min-h-0' });
  });

  it('Speak steps aside while the story search has focus (founder decision)', () => {
    expect(read('app/components/partners/live-mode-view.tsx')).toMatch(/className="group\/idle flex flex-col h-full min-h-0"/);
    expect(read('app/components/partners/story-search-picker.tsx')).toMatch(/data-story-search/);
  });
});
