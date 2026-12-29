import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lingui } from '@lingui/vite-plugin';
import { defineConfig } from 'vite';
import { i18nPlugin } from '../../../../scripts/i18n/vite-plugin';

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, 'entry.tsx');
const configPath = path.resolve(here, '../../../../scripts/i18n/lingui.config.ts');

/** The app's own plugin, or with P1945_TOOL_DEFAULT the build tool's default (the control). */
export default defineConfig({
  root: here,
  logLevel: 'error',
  plugins: [process.env.P1945_TOOL_DEFAULT ? lingui({ configPath, macroTransform: {} }) : i18nPlugin()],
  build: { minify: false, lib: { entry, formats: ['es'], fileName: () => 'out.js' }, rollupOptions: { external: (id) => id !== entry } },
});
