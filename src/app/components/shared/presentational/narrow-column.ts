/**
 * @file narrow-column.ts
 * @description True inside a column that is phone-narrow on a wide window, such as the call screen's 360 px chat panel
 * (P1711, founder 2026-11-26: the point card there overflowed, its buttons cut off, the chat scrolled sideways). The
 * window-width breakpoints (`sm:`) would give such a column the desktop layout; components that read this keep their
 * phone layout instead. Only the point card's buttons (PositionButtons) read it so far, the one overflow found there;
 * other `sm:` layouts inside the panel are unchanged (review round 10, Gemini 3).
 */
import { createContext } from 'react';

export const NarrowColumn = createContext(false);

/** A window-width class, dropped inside a narrow column. */
export const atSm = (inNarrowColumn: boolean, classes: string): string => (inNarrowColumn ? '' : classes);
