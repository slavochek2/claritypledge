/**
 * @file section-wait-deadline.ts
 * @description P1586: how long a section wait shows its skeleton before a readable line. Shared by SectionWait and the
 * call screen's chat panel wait (P1711 review round 23, Codex 4), so the two cannot drift apart.
 */

/** Shorter than the page loader's 15s: the page around the section is already drawn and usable. */
export const SECTION_WAIT_DEADLINE_MS = 10_000;
