/**
 * @file build.mjs
 * @description Builds the face avatar page as plain files that work in any folder of any https site.
 * Usage: node scripts/face-avatar-site/build.mjs <output folder, must be new or empty>
 */
import path from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { i18nPlugin } from '../i18n/vite-plugin.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const out = process.argv[2] && path.resolve(process.argv[2]);
if (!out || (existsSync(out) && readdirSync(out).length)) {
  console.error('Give a new or empty output folder.');
  process.exit(2);
}
process.chdir(repo); // Tailwind finds the classes in use from here
await build({
  configFile: false,
  envDir: false, // no keys or settings of the app end up in these files
  root: here,
  base: './',
  publicDir: false,
  plugins: [i18nPlugin(), react()], // P1945: the app's components hold translation macros, compiled before the JSX
  resolve: { alias: { '@': path.join(repo, 'src') } },
  css: { postcss: repo },
  build: { outDir: out, emptyOutDir: false, target: 'es2020' },
});
