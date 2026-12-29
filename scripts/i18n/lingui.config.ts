import { defineConfig } from '@lingui/conf';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCE_LANGUAGE } from '../../src/i18n/languages';

// P1945: how the English is found in the code. The translations are not the library's catalogs: catalogs.ts says how they are kept.
export default defineConfig({
  rootDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  sourceLocale: SOURCE_LANGUAGE,
  locales: [SOURCE_LANGUAGE],
  // Keeps the English in production builds: it is the fallback for a missing translation.
  descriptorFields: 'message',
  // No provider needed anywhere (src/i18n/use-language.ts says why).
  runtimeConfigModule: {
    i18n: ['@/i18n/i18n', 'i18n'],
    Trans: ['@/i18n/trans', 'Trans'],
    useLingui: ['@/i18n/use-language', 'useLingui'],
  },
  catalogs: [
    {
      path: '<rootDir>/src/locales/{locale}/messages',
      include: ['<rootDir>/src'],
      exclude: ['**/*.test.*', '**/tests/**', '**/node_modules/**'],
    },
  ],
});
