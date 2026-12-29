// Head helpers for canonical and robots. Called by SEO, NoIndex and start-up (main.tsx); together
// they keep the page at exactly one canonical and one robots tag, always.
//
// The tags created here carry no data-rh attribute on purpose: react-helmet-async treats every
// head tag with data-rh as its own and removes it at its next commit, which would delete the
// canonical on a page whose SEO settles before Helmet does.

import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export const BASE_URL = "https://claritypledge.com";

function canonicalTags(): HTMLLinkElement[] {
  return [...document.querySelectorAll<HTMLLinkElement>('link[rel="canonical"]')];
}

/** Points the page's single canonical at `href`: updates the first tag in place, drops any extra. */
export function setCanonical(href: string) {
  const [first, ...extra] = canonicalTags();
  extra.forEach((el) => el.remove());
  let el = first;
  if (!el) {
    el = document.createElement("link");
    el.setAttribute("rel", "canonical");
    document.head.appendChild(el);
  }
  el.setAttribute("href", href);
}

export function removeCanonical() {
  canonicalTags().forEach((el) => el.remove());
}

/** Sets the page's single robots tag in place, creating it when missing; drops any extra. */
export function setRobots(content: string) {
  const [first, ...extra] = [...document.querySelectorAll<HTMLMetaElement>('meta[name="robots"]')];
  extra.forEach((el) => el.remove());
  let el = first;
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute("name", "robots");
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

/** Marks the page noindex and gives it no canonical. */
export function applyNoIndex() {
  setRobots("noindex, nofollow");
  removeCanonical();
}

/** Back to the state a page with no SEO of its own has: homepage canonical, indexable. */
export function restoreDefaultHead() {
  setCanonical(BASE_URL);
  setRobots("index, follow");
}

/** Called once at startup, before the first render. index.html ships no canonical; a page
 *  without its own address then names the homepage. Adds it only when none exists. A canonical
 *  already in the page (a filled page carries its own) is left alone. */
export function ensureHomepageCanonical() {
  if (canonicalTags().length === 0) setCanonical(BASE_URL);
}

const PAGE_DATA_ATTR = "data-page-data";

/** The page's structured data (JSON-LD). One owner, so it leaves with its page: Helmet can keep
 *  the old page's block after navigation. Returns the undo, which removes only this block. */
export function addJsonLd(json: string): () => void {
  document.head.querySelectorAll(`script[${PAGE_DATA_ATTR}]`).forEach((el) => el.remove());
  const el = document.createElement("script");
  el.type = "application/ld+json";
  el.setAttribute(PAGE_DATA_ATTR, "");
  el.textContent = json;
  document.head.appendChild(el);
  return () => el.remove();
}

// ── Pages the build filled in (P1765) ───────────────────────────────────────────
// A filled page is index.html with one page's title, description, canonical, preview tags and
// site data already in place, every tag it added or replaced marked data-filled. Those values
// belong to that one address, so they are dropped the moment the app takes over the head.

export const FILLED_ATTR = "data-filled";

/** What index.html itself ships (a test checks both against the file). */
export let INDEX_HTML_TITLE = follow(() => t`ClarityPledge: Verify understanding before you agree or disagree`, (words) => {
  // A page without a title of its own shows this one: it changes with the language there too.
  if (document.title === INDEX_HTML_TITLE) document.title = words; // i18n-ignore: what this put there before
  INDEX_HTML_TITLE = words;
});
export let INDEX_HTML_DESCRIPTION =
  follow(() => t`Verify shared understanding before you agree or disagree on high-stakes matters.`, (words) => { INDEX_HTML_DESCRIPTION = words; });

const plainMetaDefaults = (): Record<string, string> => ({
  title: INDEX_HTML_TITLE,
  description: INDEX_HTML_DESCRIPTION,
});

/** Puts a meta tag index.html ships (title, description) back to its plain content, or does
 *  nothing for any other key. */
export function resetPlainMeta(name: string) {
  const defaults = plainMetaDefaults();
  const content = Object.hasOwn(defaults, name) ? defaults[name] : undefined;
  const el = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (content !== undefined && el) el.setAttribute("content", content);
}

/** Undoes a filled page's head: title, description and canonical go back to the plain defaults
 *  (the canonical to the homepage's), every other tag the build added is removed. Does nothing
 *  on a page that was not filled, and is safe to call any number of times. */
export function clearFilledHead() {
  const filled = [...document.head.querySelectorAll(`[${FILLED_ATTR}]`)];
  if (filled.length === 0) return;
  document.title = INDEX_HTML_TITLE;
  for (const el of filled) {
    const name = el.getAttribute("name");
    if (el.tagName === "TITLE") {
      el.removeAttribute(FILLED_ATTR);
    } else if (el.tagName === "META" && name !== null && Object.hasOwn(plainMetaDefaults(), name)) {
      resetPlainMeta(name);
      el.removeAttribute(FILLED_ATTR);
    } else if (el.tagName === "LINK" && el.getAttribute("rel") === "canonical") {
      el.setAttribute("href", BASE_URL);
      el.removeAttribute(FILLED_ATTR);
    } else {
      el.remove();
    }
  }
}
