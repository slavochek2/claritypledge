import { uiLocale } from "@/i18n/format";
import { t } from "@lingui/core/macro";
import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import { isSystemTag } from '@/lib/feed-utils'
import { URL_RUN } from '@/lib/linkify'

// P1692: the address helpers live in '@/lib/profile-path'. They are also exported here so a file that is over the
// size limit (and so may not gain an import statement) can take them through the utils import it already has.
export { profilePath, comparePath, pathSegment } from '@/lib/profile-path'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Strips the reserved "Agent ·" prefix from an agent account's display name.
 *
 * P1104: every agent account is named `Agent · {subject}`, so `getInitials` read the leading
 * "Agent" as the first name and produced "AR" for `Agent · Jordan Rivera` — and "A" plus one
 * letter for EVERY agent in the product. Half the monogram carried no information, and at row
 * size agents stopped being distinguishable from each other.
 *
 * The subject's initials are used instead. That the row is a machine reading is already carried
 * by four other channels — the square silhouette, the drained colour, the missing pledge ring,
 * and the name itself — so the avatar's remaining job is saying WHICH reading this is.
 *
 * Tolerant of the separator because the display name is data: the DB guard normalises what may
 * be RESERVED, not what must be RENDERED, so a name may reach here with any separator glyph or
 * none. Precisely: ONE run of separator characters is consumed, which is what the creation RPC
 * emits. A hand-built name with two separated runs ("Agent -- · X") keeps the second one and the
 * monogram picks it up — measured, not assumed. Falls back to the original string when stripping
 * would leave nothing.
 *
 * Only reached when the caller already knows the row is an agent (`gravatar-avatar.tsx`), which
 * is what keeps a HUMAN named "Agent Smith" — a name the reserved-name guard deliberately leaves
 * available — from being shortened to "Smith". The gate is the protection; this function has no
 * opinion about it.
 */
export function stripAgentPrefix(name?: string): string | undefined {
  if (!name?.trim()) return name;
  // (?![\p{L}\p{N}]) is load-bearing: without it "Agentic Systems" matched the leading "Agent"
  // and became "ic Systems". The prefix only counts when the word ENDS there.
  const stripped = name.replace(/^\s*agent(?![\p{L}\p{N}])\s*[^\p{L}\p{N}\s]*\s*/iu, '');
  return stripped.trim() ? stripped : name;
}

/**
 * Generate initials from a full name (e.g., "John Doe" -> "JD")
 * Returns up to 2 uppercase characters. Returns "?" for empty/undefined names.
 */
export function getInitials(fullName?: string): string {
  if (!fullName?.trim()) return "?";
  const parts = fullName.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
}

/**
 * Generate a Gravatar URL for an email address using SHA-256 hash.
 * Gravatar supports SHA-256 as an alternative to MD5.
 * Returns undefined if email is not provided or if crypto API is unavailable.
 */
export async function getGravatarUrl(email?: string, size = 160): Promise<string | undefined> {
  if (!email?.trim()) return undefined;

  try {
    // crypto.subtle requires secure context (HTTPS or localhost)
    if (!crypto?.subtle) return undefined;

    const msgBuffer = new TextEncoder().encode(email.trim().toLowerCase());
    const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    return `https://www.gravatar.com/avatar/${hashHex}?s=${size}&d=404`;
  } catch {
    // Crypto API unavailable (e.g., non-secure context, unsupported browser)
    return undefined;
  }
}

/**
 * Copy text to clipboard with fallback for older browsers.
 * Uses modern Clipboard API when available, falls back to execCommand.
 * @returns true if copy succeeded, false otherwise
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    } else {
      // Fallback for older browsers or non-secure contexts
      const textArea = document.createElement("textarea");
      textArea.value = text;
      textArea.style.position = "fixed";
      textArea.style.left = "-999999px";
      textArea.style.top = "-999999px";
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      const success = document.execCommand("copy");
      document.body.removeChild(textArea);
      return success;
    }
  } catch {
    return false;
  }
}

export async function shareOrCopy(
  title: string,
  url: string
): Promise<'shared' | 'copied' | 'dismissed' | 'failed'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, url });
      return 'shared';
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') return 'dismissed';
      // non-abort native-share error — fall through to clipboard
    }
  }
  const copied = await copyToClipboard(url);
  return copied ? 'copied' : 'failed';
}

/**
 * Generate a consistent avatar background color from a name.
 * Uses the sum of character codes to deterministically pick from a palette.
 * @param name - The name to generate color from
 * @param customColor - Optional custom color to use instead (pass-through)
 * @returns Tailwind CSS class for background color (e.g., "bg-blue-500")
 */
export function getAvatarColor(name: string, customColor?: string): string {
  if (customColor) return customColor;

  const colors = [
    "bg-blue-500",
    "bg-purple-500",
    "bg-green-500",
    "bg-orange-500",
    "bg-pink-500",
    "bg-teal-500",
    "bg-indigo-500",
    "bg-red-500",
  ];

  const index = name
    .split("")
    .reduce((acc, char) => acc + char.charCodeAt(0), 0);
  return colors[index % colors.length];
}

/**
 * Format a date string as relative time (e.g., "5m ago", "2h ago", "3d ago").
 * Falls back to localized date format for dates older than 7 days.
 */
export function formatRelativeTime(dateString: string): string {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) return t`just now`;
  if (diffMin < 60) return t`${diffMin}m ago`;
  if (diffHour < 24) return t`${diffHour}h ago`;
  if (diffDay < 7) return t`${diffDay}d ago`;
  return date.toLocaleDateString(uiLocale('device'));
}

/**
 * Strip hashtag strings from content text when they match entries in a tags array.
 * Used to avoid rendering tags twice — once as raw `#hashtag` in text and once as TagPill components.
 *
 * Uses word-boundary-aware matching: `#tag` is stripped only when followed by whitespace,
 * punctuation, or end-of-string. This prevents `#st7` from stripping part of `#st77`.
 *
 * @param content - The raw content text potentially containing hashtag strings
 * @param tags - Array of tag names (without #) that have structured TagPill components
 * @returns Content with matching hashtag strings removed, trimmed, with collapsed whitespace
 */
/**
 * Extracts hashtags from content text, returning deduplicated lowercase tag names.
 * @param content - Text that may contain #hashtag patterns
 * @returns Array of unique lowercase tag names (without the # prefix)
 */
// P1660: a `#` inside a link is a fragment, not a tag. Links are masked before any
// tag is read, for extraction (tags are SAVED from this — create-story-page) and for
// stripping alike. The placeholder is `\uE000<index>\uE001`: no `#`, and the private-use brackets keep its digits from joining a neighbouring word.
// The http(s) half is linkify's own URL_RUN, so what is protected is exactly what the app
// renders as a link (brackets in a query included); `www.` uses the same character class.
// A markdown target may carry a title
// (`[x](#a "Title")`), so it runs to the first `)` on its line.
const LINK_SPAN = new RegExp(`\\b${URL_RUN.source}|\\bwww\\.[^\\s<>"']+|\\]\\([^)\\n]*\\)`, 'gi');
function maskLinks(content: string): { text: string; restore: (s: string) => string } {
  // Text that already holds the placeholder characters is left unmasked rather than risk
  // restoring the wrong span (they come only from pasted private-use glyphs).
  if (/[\uE000\uE001]/.test(content)) return { text: content, restore: (s) => s };
  const spans: string[] = [];
  const text = content.replace(LINK_SPAN, (span) => {
    spans.push(span);
    return `\uE000${spans.length - 1}\uE001`;
  });
  return { text, restore: (s) => s.replace(/\uE000(\d+)\uE001/g, (_, i: string) => spans[Number(i)] ?? "") };
}
// A tag starts a token (P1660): not after a letter, combining mark, digit, `_`, `#` or `/` in any script
// (`issue#12`, `café#x`, and a scheme-less link such as `example.com/#x`). Extraction and
// stripping share this start rule and the rule that `#node.js`, `#a/#b` and `#a#b` are not tags. A
// typed `#canvas:problem` still extracts `canvas` (P1508 pins it: a typed tag never becomes the
// `canvas:problem` box tag); stripping leaves such a token whole.
// Their END rules still differ for `-`, `'`, `*`, quotes and brackets (`#ai-powered`,
// `#trust's`): those are extracted but not stripped, as before this fix.
// The start rule is a CAPTURED prefix, never a lookbehind: Safari/iOS before 16.4 throws on a
// regex lookbehind at construction and takes every page that loads this module down with it
// (P983, decisions.md 2026-07-08; pinned by src/tests/no-regex-lookbehind.test.ts). Group 1
// is the prefix (or empty at the start of the text); callers keep it.
const TAG_START = '(^|[^\\p{L}\\p{M}\\p{N}_#/])';
const TAG_IN_TEXT = new RegExp(`${TAG_START}#(\\w+)(?!\\w|\\.\\w|[/#])`, 'gu');

/** Lowercased, de-duplicated tags in `content`, links masked first (P1660). */
function tagsInText(content: string): string[] {
  if (typeof content !== 'string') return []; // P1804: missing text must not crash a page
  const tags = [...maskLinks(content).text.matchAll(TAG_IN_TEXT)].map(m => (m[2] ?? '').toLowerCase());
  return [...new Set(tags)];
}

export function extractHashtags(content: string): string[] {
  // P630: Filter out system tags — only user tags flow through auto-extraction
  return tagsInText(content).filter(t => !isSystemTag(t));
}

/** Extract ALL hashtags including system tags — used by stripHashtags fallback only. */
function extractAllHashtags(content: string): string[] {
  return tagsInText(content);
}

export function stripHashtags(content: string, tags?: string[]): string {
  if (typeof content !== 'string') return ''; // P1804
  // P630: Strip user tags from the tags array AND any system-pattern hashtags found in the text.
  // This ensures #st8 #understanding are stripped even when callers only pass user tags.
  const userTags = tags && tags.length > 0 ? tags : extractHashtags(content);
  const systemTagsInText = extractAllHashtags(content).filter(t => isSystemTag(t));
  const effectiveTags = [...new Set([...userTags, ...systemTagsInText])];
  if (effectiveTags.length === 0) return content;

  const masked = maskLinks(content);
  let result = masked.text;
  for (const tag of effectiveTags) {
    // `#tag` at the start of a token (TAG_START, P1660), ending at
    // whitespace, `,;!?)`, end of text, or `.`/`:` NOT followed by a word character
    // (P1660: `#node.js` is one token). Partial matches like #st7 inside #st77 are excluded.
    const pattern = new RegExp(`${TAG_START}#${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|[,;!?)]|[.:](?!\\w)|$)`, 'giu');
    result = result.replace(pattern, '$1');
  }
  result = masked.restore(result);

  // Tidy the gaps the removed tags leave behind — WITHOUT touching line structure.
  // `\s{2,}` used to do this, and `\s` includes `\n`: a blank line between two
  // paragraphs is two whitespace characters, so every paragraph break in every story
  // collapsed into a single space and the text rendered as one run-on block (founder,
  // 2026-09-28, on the live ST1 story). Runs of SPACES and TABS collapse; newlines are
  // structure and survive, capped at one blank line.
  return result
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
