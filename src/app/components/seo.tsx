import { useContext, useEffect } from "react";
import { SeoCollectorContext } from "./seo-collector";
import { buildSeoHead, type MetaTag, type SEOProps } from "./seo-values";
import {
  INDEX_HTML_TITLE,
  addJsonLd,
  applyNoIndex,
  clearFilledHead,
  resetPlainMeta,
  restoreDefaultHead,
  setCanonical,
  setRobots,
} from "./seo-head";

// ── Direct meta tag helpers (React 19 / react-helmet-async compatibility) ──────
//
// react-helmet-async v2 does not update <meta property="..."> tags in React 19
// because React 19 extracts <meta> elements from the render tree before Helmet
// can process them as children. We bypass this by using direct DOM manipulation
// via useEffect for all <meta> tags. <title> is still handled by Helmet because
// React 19 supports native title deduplication.
//
// Canonical and robots are not set through <Helmet> either. React 19 hoists <link> itself,
// so React, not Helmet, would own such a tag and Helmet could never dedupe or replace it;
// it would land next to another one, and crawlers discard a page with two canonicals.
// seo-head.ts updates a single tag in place instead. index.html ships no canonical (the app
// adds the homepage one at startup, ensureHomepageCanonical) and one static robots tag.
//
// The values themselves come from buildSeoHead (seo-values.ts). The build step renders a page
// without a browser and reads the same values through SeoCollectorContext.

function setMeta({ attr, key, content }: MetaTag) {
  let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    el.setAttribute("data-rh", "true");
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function removeMeta({ attr, key }: MetaTag) {
  const el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"][data-rh="true"]`);
  if (el) el.remove();
}

export function SEO(props: SEOProps) {
  const { title, metas, canonical, robots, jsonLd } = buildSeoHead(props);
  const collector = useContext(SeoCollectorContext);
  collector?.collect({ title, metas, canonical, robots, jsonLd });

  // Apply meta tags directly to avoid react-helmet-async / React 19 incompatibility.
  // React 19 extracts <meta> children from the Helmet render tree, so Helmet never
  // gets to call updateTags() for them. Direct DOM manipulation is the reliable path.
  const metasKey = JSON.stringify(metas);
  const jsonLdText = JSON.stringify(jsonLd);
  useEffect(() => {
    // A filled page's own head goes first, then this page's values are written over the plain one.
    clearFilledHead();
    if (document.title !== title) document.title = title;
    metas.forEach(setMeta);
    const removeJsonLd = addJsonLd(jsonLdText);
    // Robots and canonical: one tag each, updated in place. A noindex page has no canonical.
    if (canonical === null) {
      applyNoIndex();
    } else {
      setRobots(robots);
      setCanonical(canonical);
    }

    return () => {
      removeJsonLd();
      // On unmount, remove dynamically added meta tags so stale tags don't linger after SPA
      // navigation (only the ones we added, data-rh="true"). The title and description that
      // index.html ships stay in place, so they go back to its plain text instead.
      metas.forEach((m) => {
        removeMeta(m);
        if (m.attr === "name") resetPlainMeta(m.key);
      });
      if (document.title === title) document.title = INDEX_HTML_TITLE;
      // A noindex set for one page must not outlive it, and the canonical goes back to the
      // homepage: a route without its own <SEO> then names the homepage rather than inheriting
      // the previous route's URL, and is indexable again.
      restoreDefaultHead();
    };
    // metasKey stands for metas (a new array each render, same content).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, metasKey, jsonLdText, canonical, robots]);

  // Nothing is drawn. The effect above owns every tag: Helmet re-asserts the last title and can keep
  // the last structured data after its page unmounts.
  return null;
}
