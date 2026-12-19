/**
 * @file role-card-fit.ts
 * @description P1857 round 6, D86: the two role cards of a pair on a desktop share one width and one height, and their
 * lines are broken so that no card has an empty strip beside its text. Pure maths, no DOM: word widths come in (measured
 * at 1 px of font size, they scale linearly), one layout goes out.
 * Limits that stand from D62: the card is at most 56% of the picture's width and a third of its height (so never over
 * the picture's centre), and its text is 12 to 20 px.
 */

export const SMALLEST = 12;
export const LARGEST = 20;
export const PAD_X = 8;
export const PAD_Y = 6;
/** Line height of the job's lines, in em; the role's own line is 1 em. */
export const JOB_LINE = 1.25;
/** The gap between the role and its job, in em. */
export const ROLE_GAP = 0.25;
/** The aim: the empty strip beside the longest line, in em. */
export const STRIP_AIM = 1.5;

export interface FitText { role: string; job: readonly string[] }
export type WidthOf = (text: string, kind: 'role' | 'job') => number;
export interface FitRoom { width: number; height: number }

export interface Fit {
  size: number;
  /** The job does not fit at the smallest size on both cards: both show the role alone. */
  roleOnly: boolean;
  /** The outer size of every card of the pair. */
  width: number;
  height: number;
  /** Per card, per sentence of the job, its lines. Empty when the role stands alone. */
  lines: string[][][];
  /** The empty strip beside the longest line, in px, the larger of the cards'. */
  strip: number;
}

/** The smaller of the pictures' rooms, so a camera held upright beside a wide one still gives equal cards. */
export function sharedRoom(rooms: readonly FitRoom[]): FitRoom {
  return { width: Math.min(...rooms.map((r) => r.width)), height: Math.min(...rooms.map((r) => r.height)) };
}

/** Greedy: as many words on a line as the width takes. Null when one word alone is wider than the width. */
export function wrapLine(text: string, inner: number, size: number, widthOf: WidthOf): string[] | null {
  const space = widthOf(' ', 'job') * size;
  const lines: string[] = [];
  let line = '';
  let used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const w = widthOf(word, 'job') * size;
    if (w > inner) return null;
    if (line && used + space + w > inner) {
      lines.push(line);
      line = word;
      used = w;
    } else {
      used = line ? used + space + w : w;
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

interface Candidate { lines: string[][][]; needed: number[]; counts: number[]; width: number; height: number; strip: number }

/** One card width tried at one size: the lines of every card and what they need. Null when it does not fit. */
function tryWidth(texts: readonly FitText[], size: number, inner: number, maxH: number, widthOf: WidthOf): Candidate | null {
  const lines: string[][][] = [];
  const needed: number[] = [];
  const counts: number[] = [];
  let height = 0;
  for (const t of texts) {
    const roleW = widthOf(t.role, 'role') * size;
    let longest = roleW;
    let count = 0;
    const paragraphs: string[][] = [];
    for (const sentence of t.job) {
      const wrapped = wrapLine(sentence, inner, size, widthOf);
      if (!wrapped) return null;
      for (const l of wrapped) longest = Math.max(longest, widthOf(l, 'job') * size);
      paragraphs.push(wrapped);
      count += wrapped.length;
    }
    if (longest > inner) return null;
    lines.push(paragraphs);
    needed.push(longest);
    counts.push(count);
    height = Math.max(height, PAD_Y * 2 + size + size * ROLE_GAP + count * size * JOB_LINE);
  }
  if (height > maxH) return null;
  const inside = Math.max(...needed);
  // One pixel over the measure, so a rounded width never cuts the last letter.
  return { lines, needed, counts, width: Math.ceil(inside) + 1 + PAD_X * 2, height: Math.ceil(height), strip: inside - Math.min(...needed) };
}

function bestJob(texts: readonly FitText[], size: number, maxW: number, maxH: number, widthOf: WidthOf): Candidate | null {
  const innerMax = maxW - PAD_X * 2;
  let best: Candidate | null = null;
  let bestKey: number[] = [];
  // Lexicographic: the smaller strip, then the smaller difference in lines, then the lower and narrower card.
  const wins = (key: number[]) => {
    for (let i = 0; i < key.length; i += 1) {
      const a = key[i] ?? 0;
      const b = bestKey[i] ?? 0;
      if (a !== b) return a < b;
    }
    return false;
  };
  for (let inner = 20; inner <= innerMax; inner += 1) {
    const c = tryWidth(texts, size, inner, maxH, widthOf);
    if (!c || c.width > maxW) continue;
    const key = [Math.round(c.strip), Math.max(...c.counts) - Math.min(...c.counts), c.height, c.width];
    if (!best || wins(key)) { best = c; bestKey = key; }
  }
  return best;
}

function roleOnlyFit(texts: readonly FitText[], maxW: number, maxH: number, widthOf: WidthOf): Fit {
  for (let size = LARGEST; size >= SMALLEST; size -= 0.5) {
    const width = Math.ceil(Math.max(...texts.map((t) => widthOf(t.role, 'role') * size))) + 1 + PAD_X * 2;
    const height = Math.ceil(PAD_Y * 2 + size);
    if (width <= maxW && height <= maxH) return { size, roleOnly: true, width, height, lines: texts.map(() => []), strip: 0 };
  }
  const width = Math.ceil(Math.max(...texts.map((t) => widthOf(t.role, 'role') * SMALLEST))) + 1 + PAD_X * 2;
  return { size: SMALLEST, roleOnly: true, width, height: Math.ceil(PAD_Y * 2 + SMALLEST), lines: texts.map(() => []), strip: 0 };
}

/** The largest size from 12 to 20 px at which every card shows its job; at that size the width with the smallest strip. */
export function fitPair(texts: readonly FitText[], room: FitRoom, widthOf: WidthOf): Fit {
  const maxW = Math.floor(room.width * 0.56);
  const maxH = Math.floor(room.height * 0.33);
  for (let size = LARGEST; size >= SMALLEST; size -= 0.5) {
    const c = bestJob(texts, size, maxW, maxH, widthOf);
    if (c) return { size, roleOnly: false, width: c.width, height: c.height, lines: c.lines, strip: c.strip };
  }
  return roleOnlyFit(texts, maxW, maxH, widthOf);
}
