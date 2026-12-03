// Head helpers for canonical and robots. Called by SEO, NoIndex and start-up (main.tsx); together
// they keep the page at exactly one canonical and one robots tag, always.
//
// The tags created here carry no data-rh attribute on purpose: react-helmet-async treats every
// head tag with data-rh as its own and removes it at its next commit, which would delete the
// canonical on a page whose SEO settles before Helmet does.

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
 *  without its own address then names the homepage. Adds it only when none exists. */
export function ensureHomepageCanonical() {
  if (canonicalTags().length === 0) setCanonical(BASE_URL);
}
