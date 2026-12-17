/**
 * P1236 Decision 4 — overlap de-duplication for live transcription slices.
 *
 * The capture side emits a 4-second slice every 4 seconds with 1 second of LEAD-IN
 * carried over from the previous slice (Finding 8: at a clean 4 s cut the word straddling
 * the boundary is destroyed — `"doesn't"` came back as `"that"`). The cost of that lead-in
 * is that the overlapped second is transcribed twice, so the same member's consecutive
 * slices repeat a few words. This module removes that repeat before the row is inserted.
 *
 * ## P1868 changes (13 s pieces, conversation)
 *
 * The text below is P1236's derivation and still holds for the exact-match core. P1868 widened
 * three things after measuring 8 public meetings: the window is 6 words, not 3; letters of every
 * script count; and up to 2 cut-off or misheard words at either edge may be passed over when 2 or
 * more words match after them, an exact match always winning. The measured cost on this file's
 * repeated-counting corpus is 121 words kept instead of 129 (tests pin both tables).
 *
 * ## Why the longest match is the WRONG rule, measured
 *
 * The obvious algorithm — strip the longest prefix of the new slice that matches a suffix
 * of the previous one — is what this module deliberately does NOT do. Replayed over the
 * committed fixture (`__fixtures__/p1236-boundary-slices.json`, the 43 real slices behind
 * Finding 8):
 *
 * Replayed over the whole corpus, counting words in the stored rows (whole-file reference
 * 134 words; the same audio cut at 4 s with no overlap gives 132; raw overlapped slices 155):
 *
 * | words per overlap second | words out | reading |
 * |---|---|---|
 * | 0 (no de-duplication) | 155 | 21 duplicated |
 * | 2 | 138 | duplicates survive |
 * | **3 (implemented)** | **129** | every strip is a genuine repeat, checked by eye |
 * | 4 / 5 / 6 | 127 | starts eating the ambiguous repeated-word region |
 * | unbounded (longest match) | 122 | **7 more words gone than at 3** |
 *
 * Repeated content ("test test test test", "1 2 3 4 5 1 2 3 4 5") lets the longest match
 * run far past what one second of speech can physically hold, and every word past that
 * point is real speech being deleted. So the bound comes from the OVERLAP DURATION, not
 * from how long a match can be found.
 *
 * **The window is set from speech rate, not fitted to this curve.** Conversational English
 * runs ~2.5-3 words/second, so one second of lead-in holds about three words; that is the
 * whole derivation. The corpus is ONE 168-second recording of sparse counting by one
 * speaker, which is the worst case for this measurement — rapid digits reach ~5 words/s, so
 * on that material a 3-word window under-strips and some duplicates survive (visible in the
 * replay as `"1 2 3 4 5 1"`). That is the intended direction of error.
 *
 * ## Bias: under-strip, never over-strip
 *
 * A surviving duplicate is visible on screen and harmless. A deleted word is invisible and
 * unrecoverable — the audio slice is not kept per-slice. Every ambiguous case below
 * therefore resolves toward keeping text:
 *
 *   - Matching is EXACT after normalisation. No fuzzy/edit-distance matching. Finding 8's
 *     `"Galaxy S22 and"` → `"23 and still doesn't work."` boundary is consequently NOT
 *     de-duplicated: the stray `23` survives. Both alternatives were built and measured
 *     over the corpus before being rejected — a <=1-mismatch fuzzy rule deleted 5 further
 *     words and still failed to strip the `23`; anchoring on the previous slice's final
 *     token did strip it, and cost 12 words. Removing that stray is not achievable by any
 *     text-only rule that does not delete real speech.
 *   - A raw token whose normalised parts are only PARTIALLY inside the matched region is
 *     kept whole (see `expandDigitRun` — one raw token can normalise to several).
 *   - An empty previous text (the previous slice was silence, or was consumed entirely)
 *     de-duplicates nothing rather than reaching further back.
 *
 * ## Normalisation is for MATCHING ONLY
 *
 * The text written to `transcribe_messages` is always the candidate's own surface form,
 * minus whole stripped tokens. Normalisation never reaches the stored row.
 *
 * Pure — no Deno, no network, no database. Unit-tested in `dedup.test.ts`.
 */

/** Upper bound on words the repeated second can carry. P1868 raised it from 3 to 6: on 8 public
 *  meetings (16 microphones, 13 s pieces) the real repeat held 4 to 8 words in 151 of 163 doubled
 *  words, and the 3-word limit left 115 of them on screen. 6 and 8 score the same there (11.5%
 *  error, 48 doubles left without the edge skip); 6 keeps more of the P1236 counting recording
 *  (127 against 122 words), so the smaller one is used. The replay tests below hold the numbers. */
export const MAX_WORDS_PER_OVERLAP_SECOND = 6;

/** P1868: how many words at either edge may be passed over as cut off or misheard. Measured
 *  causes: the first word of the new piece cut or heard differently (17 doubled words), the last
 *  word of the old piece cut or dropped (14). */
export const MAX_EDGE_SKIP = 2;

/** P1868: a match after a skip must be at least this long. One word after a skip deleted real
 *  speech twice on the public meetings ("1-word match" row of the spec's fix table); two did not. */
export const MIN_MATCH_AFTER_SKIP = 2;

/** Capture-side lead-in, in seconds. Mirrors `slice-recorder.ts`; Finding 8 measured 1 s
 *  as sufficient to recover a word straddling the cut. */
export const OVERLAP_SECONDS = 1;

export interface DedupOptions {
  /** Lead-in duration the capture side actually used for this slice. */
  overlapSeconds?: number;
  /** Words-per-second bound used to convert that duration into a token window. */
  maxWordsPerSecond?: number;
  /** Edge words that may be passed over (P1868). 0 = the exact-match rule of P1236. */
  maxEdgeSkip?: number;
}

export interface DedupResult {
  /** The candidate's own text with the overlapping prefix removed. May be empty. */
  text: string;
  /** How many raw tokens were removed. Zero means nothing matched. */
  strippedTokens: number;
  /** The token window the match was bounded to — surfaced so tests and logs can see it. */
  window: number;
}

const SPOKEN_DIGITS: Record<string, string> = {
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
};

/**
 * Splits a run of digits into separate tokens.
 *
 * Gemini renders the same spoken digits inconsistently ACROSS slices — the fixture holds
 * `"Test three two four."` immediately followed by `"3 2 4 3 2 4 3 2 4"`, and one slice
 * came back as the single token `"341113"`. Without this the overlap at those boundaries is
 * invisible and the duplicate survives. `S22` is left alone: it is not a pure digit run.
 */
function expandDigitRun(token: string): string[] {
  return /^\d{2,}$/.test(token) ? token.split('') : [token];
}

/** One normalised token, tagged with the raw token it came from. */
interface NormToken {
  value: string;
  rawIndex: number;
}

/** Splits on whitespace, preserving surface form. */
export function rawTokens(text: string): string[] {
  return text.split(/\s+/).filter((t) => t.length > 0);
}

/**
 * Lowercases, drops punctuation, maps spoken number words to digits and splits digit runs.
 * Returns one entry per normalised token, each tagged with its source raw-token index —
 * a single raw token can produce several (`"341113"` → six).
 */
export function normaliseForMatch(raws: string[]): NormToken[] {
  const out: NormToken[] = [];
  raws.forEach((raw, rawIndex) => {
    // P1868: letters, marks and digits of every script. The old `[^\w\s']` was ASCII-only in
    // JavaScript, so "für" became "f r" and a Cyrillic word became nothing (Russian repeats
    // were never removed). Apostrophes are dropped, not split on, so "don't" matches "dont".
    // NFC first, so "für" typed as one letter and as u + combining mark compare equal.
    const cleaned = raw
      .normalize('NFC')
      .toLowerCase()
      .replace(/['\u2019]/g, '')
      .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ');
    for (const piece of cleaned.split(/\s+/)) {
      if (!piece) continue;
      const mapped = SPOKEN_DIGITS[piece] ?? piece;
      for (const value of expandDigitRun(mapped)) {
        out.push({ value, rawIndex });
      }
    }
  });
  return out;
}

/**
 * Longest k ≤ `window` such that the first k normalised tokens of `current` equal the last
 * k of `previous`. Zero when nothing matches.
 *
 * Longest-within-the-window, not longest-overall: the window is what makes this safe, and
 * within it a longer match is strictly better evidence than a shorter one.
 */
export function overlapTokenCount(
  previous: NormToken[],
  current: NormToken[],
  window: number,
): number {
  const limit = Math.min(window, previous.length, current.length);
  let best = 0;
  for (let k = 1; k <= limit; k++) {
    let equal = true;
    for (let i = 0; i < k; i++) {
      if (current[i].value !== previous[previous.length - k + i].value) {
        equal = false;
        break;
      }
    }
    if (equal) best = k;
  }
  return best;
}

/** Where the repeat sits: `skip` normalised tokens of the current piece are passed over, then
 *  `matched` tokens equal the previous piece's tail (less `tailSkip` dropped tokens). */
export interface OverlapMatch {
  skip: number;
  tailSkip: number;
  matched: number;
}

/**
 * P1868: the repeat, allowing up to `maxSkip` cut-off or misheard words at either edge.
 *
 * Order of preference, each step the under-strip choice:
 *   1. an exact match with no skip at all (the old rule), longest within the window;
 *   2. otherwise the match with the fewest skipped words, and among those the longest.
 * A match after any skip must be at least `minAfterSkip` long. Null when nothing qualifies.
 */
export function findOverlap(
  previous: NormToken[],
  current: NormToken[],
  window: number,
  maxSkip = MAX_EDGE_SKIP,
  minAfterSkip = MIN_MATCH_AFTER_SKIP,
): OverlapMatch | null {
  let best: OverlapMatch | null = null;
  const rank = (m: OverlapMatch) => [m.skip === 0 && m.tailSkip === 0 ? 1 : 0, -(m.skip + m.tailSkip), m.matched];
  const better = (a: OverlapMatch, b: OverlapMatch) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] > rb[i];
    return false;
  };
  for (let skip = 0; skip <= maxSkip; skip++) {
    for (let tailSkip = 0; tailSkip <= maxSkip; tailSkip++) {
      if (tailSkip >= previous.length || skip >= current.length) continue; // nothing left to match (a negative slice end would only repeat a smaller skip)
      const prev = tailSkip ? previous.slice(0, previous.length - tailSkip) : previous;
      const cur = current.slice(skip);
      const matched = overlapTokenCount(prev, cur, window);
      if (matched === 0) continue;
      if ((skip || tailSkip) && matched < minAfterSkip) continue;
      const m = { skip, tailSkip, matched };
      if (!best || better(m, best)) best = m;
    }
  }
  return best;
}

/**
 * Removes from `candidateText` the leading words it shares with the end of `previousText`.
 *
 * `previousText` is the same member's most recently stored `transcribe_messages` row — i.e.
 * already de-duplicated itself. Stripping a row's HEAD never changes its TAIL, so matching
 * against the stored form is equivalent to matching against the raw slice, except when a
 * previous row was consumed entirely; that case is handled by returning the candidate
 * unchanged (under-strip bias) rather than by reaching further back through the table.
 */
export function dedupeSliceText(
  previousText: string | null | undefined,
  candidateText: string,
  options: DedupOptions = {},
): DedupResult {
  const overlapSeconds = options.overlapSeconds ?? OVERLAP_SECONDS;
  const maxWordsPerSecond = options.maxWordsPerSecond ?? MAX_WORDS_PER_OVERLAP_SECOND;
  const window = Math.max(0, Math.ceil(overlapSeconds * maxWordsPerSecond));

  const candidateRaws = rawTokens(candidateText ?? '');
  const unchanged: DedupResult = {
    text: candidateRaws.join(' '),
    strippedTokens: 0,
    window,
  };

  if (window === 0 || candidateRaws.length === 0) return unchanged;

  const previousRaws = rawTokens(previousText ?? '');
  if (previousRaws.length === 0) return unchanged;

  const previousNorm = normaliseForMatch(previousRaws);
  const candidateNorm = normaliseForMatch(candidateRaws);
  const match = findOverlap(previousNorm, candidateNorm, window, options.maxEdgeSkip ?? MAX_EDGE_SKIP);
  if (!match) return unchanged;
  // Skipped leading tokens are removed with the repeat: they are the cut-off or misheard copy of
  // a word the previous piece already holds. The previous piece is stored and never changed.
  const k = match.skip + match.matched;

  // Strip whole raw tokens only. A raw token that normalises to several parts (a digit run)
  // is removed only when EVERY one of its parts lies inside the matched region — a partial
  // match leaves it standing, which duplicates rather than corrupts.
  //
  // `contributes` is not redundant with `allPartsMatched`. A raw token that normalises to
  // NOTHING — one made entirely of punctuation, `"--"` or a bare em-dash — satisfies
  // "every part is inside the match" vacuously, and an earlier version stripped such a token
  // even when it sat BEFORE the overlap and had never been matched by anything. Requiring at
  // least one part makes the loop stop there instead, which is the module's stated bias:
  // declining to strip leaves a duplicate, stripping on a vacuous truth destroys content
  // nothing verified.
  const lastMatchedRawIndex = candidateNorm[k - 1].rawIndex;
  const contributes = (rawIndex: number) =>
    candidateNorm.some((t) => t.rawIndex === rawIndex);
  const allPartsMatched = (rawIndex: number) =>
    candidateNorm.every((t, i) => t.rawIndex !== rawIndex || i < k);

  // P1868: a punctuation-only token BETWEEN stripped words and the rest of the match ("want — to
  // get the actual") is inside the verified span, not before it, so it goes with it. One at the
  // very start still stops the loop, as above.
  const insideSpan = (rawIndex: number) => rawIndex > 0 && rawIndex < lastMatchedRawIndex;

  let strippedTokens = 0;
  while (
    strippedTokens <= lastMatchedRawIndex &&
    strippedTokens < candidateRaws.length &&
    (contributes(strippedTokens) || insideSpan(strippedTokens)) &&
    allPartsMatched(strippedTokens)
  ) {
    strippedTokens++;
  }

  return {
    text: candidateRaws.slice(strippedTokens).join(' '),
    strippedTokens,
    window,
  };
}
