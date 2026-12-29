/**
 * @file no-name.ts
 * @description P1945: a word that stands in for a missing name is not a name. The data layer gives it in the reader's language and older
 * rows hold it in English, so a screen that asks "is there a name?" compares with both.
 */
import { t } from '@lingui/core/macro';

const shown = { Unknown: () => t`Unknown`, Someone: () => t`Someone`, Anonymous: () => t`Anonymous` };

export const isStandIn = (name: string, ...words: (keyof typeof shown)[]): boolean =>
  words.some((word) => name === word || name === shown[word]());
