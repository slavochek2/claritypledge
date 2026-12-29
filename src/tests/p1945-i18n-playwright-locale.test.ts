import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/** The app follows the browser's language, so a browser test that names none would read another language on another machine. */
it('every Playwright config opens the app in English', () => {
  const configs = execFileSync('git', ['grep', '-lE', 'defineConfig.*@playwright/test|PlaywrightTestConfig', '--', ':!src/tests', ':!*.sh'], { encoding: 'utf8' }).trim().split('\n');
  expect(configs).toEqual(expect.arrayContaining(['playwright.config.ts', 'e2e/offline/playwright.config.ts', 'e2e/live/p1882.config.ts']));
  const languages = (file: string) => [...readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, '').matchAll(/\blocale: ['"`]([^'"`]+)/g)].map((m) => m[1]);
  expect(configs.filter((file) => !languages(file).length || languages(file).some((tag) => tag !== 'en-US'))).toEqual([]);
});
