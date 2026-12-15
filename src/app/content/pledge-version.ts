/**
 * @file pledge-version.ts
 * @description The current pledge version, apart from the pledge text so a file that only stamps the version does not
 * pull the whole text into the file every opening downloads (P1587). Must name a key of PLEDGE_VERSIONS
 * (pledge-text.tsx checks it).
 */
export const CURRENT_PLEDGE_VERSION = 5 as const;
