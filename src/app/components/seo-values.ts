// The values a page's SEO tags carry, as a pure function of the SEO props. The browser
// component (seo.tsx) applies them to the document; the build step (scripts/prerender) reads
// the same values from a collector, so both always agree.
import { copyOf, follow } from "@/i18n/copy";
import { t } from "@lingui/core/macro";
import { SAME_AS_URLS } from "./layout/social-links";
import { BASE_URL } from "./seo-head";
import { fullImageUrl } from "@/lib/site-image-url";

export interface SEOProps {
  title?: string;
  description?: string;
  url?: string;
  image?: string;
  type?: "website" | "profile" | "article";
  noIndex?: boolean;
  // For profile pages
  profile?: {
    name: string;
    role?: string;
    signedAt?: string;
  };
  // For article pages
  article?: {
    headline: string;
    author: string;
    authorUrl?: string;
    datePublished: string;
    dateModified?: string;
  };
}

export interface MetaTag {
  attr: "name" | "property";
  key: string;
  content: string;
}

export interface SeoHeadValues {
  title: string;
  metas: MetaTag[];
  /** Absolute canonical URL, or null on a noindex page. */
  canonical: string | null;
  robots: string;
  jsonLd: object | object[];
}

export let DEFAULT_TITLE = follow(() => t`ClarityPledge: Verify understanding before you agree or disagree`, (words) => { DEFAULT_TITLE = words; });
export let DEFAULT_DESCRIPTION =
  follow(() => t`Reveal and bridge the understanding gap with your business partner, before it costs you the partnership.`, (words) => { DEFAULT_DESCRIPTION = words; });
export const DEFAULT_IMAGE = "https://claritypledge.com/clarity-pledge-icon.png";

// Organization schema - used on all pages
const organizationSchema = copyOf(() => ({
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "ClarityPledge",
  url: BASE_URL,
  logo: DEFAULT_IMAGE,
  description:
    t`Help you and your business partner reveal and bridge the gaps in how well you understand each other.`,
  // Entity-linking: tells search engines these external profiles are the same
  // organization. Single source of truth in layout/social-links.ts.
  sameAs: SAME_AS_URLS,
}));

function formatDateWithTimezone(date: string) {
  // Google Rich Results needs a timezone; a date with a time part is left as is.
  return date.includes("T") ? date : `${date}T00:00:00Z`;
}

function profileSchema(profile: NonNullable<SEOProps["profile"]>, fullUrl: string, description: string) {
  return {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    mainEntity: {
      "@type": "Person",
      name: profile.name,
      ...(profile.role && { jobTitle: profile.role }),
      url: fullUrl,
    },
    dateCreated: profile.signedAt,
    description,
  };
}

function articleSchema(article: NonNullable<SEOProps["article"]>, fullUrl: string, description: string, image: string) {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.headline,
    author: {
      "@type": "Person",
      name: article.author,
      ...(article.authorUrl && { url: fullImageUrl(article.authorUrl, BASE_URL) }),
    },
    publisher: organizationSchema,
    datePublished: formatDateWithTimezone(article.datePublished),
    ...(article.dateModified && { dateModified: formatDateWithTimezone(article.dateModified) }),
    description,
    mainEntityOfPage: { "@type": "WebPage", "@id": fullUrl },
    image,
  };
}

const webSiteSchema = copyOf(() => ({
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "ClarityPledge",
  url: BASE_URL,
  description: DEFAULT_DESCRIPTION,
  potentialAction: {
    "@type": "SearchAction",
    target: {
      "@type": "EntryPoint",
      urlTemplate: `${BASE_URL}/pledgers?search={search_term_string}`,
    },
    "query-input": "required name=search_term_string",
  },
}));

function fullTitleFor(title: string | undefined, profile: SEOProps["profile"]): string {
  if (!title) return DEFAULT_TITLE;
  // Profile pages get a longer, more descriptive title.
  return profile
    ? t`${title}'s Clarity Pledge - Public Commitment to Clear Communication`
    : t`${title} | ClarityPledge`;
}

function metaList(v: { fullTitle: string; description: string; type: string; fullUrl: string; image: string }): MetaTag[] {
  const wide = v.image.includes("/banners/");
  const n = (key: string, content: string): MetaTag => ({ attr: "name", key, content });
  const p = (key: string, content: string): MetaTag => ({ attr: "property", key, content });
  return [
    n("title", v.fullTitle),
    n("description", v.description),
    p("og:type", v.type),
    p("og:url", v.fullUrl),
    p("og:title", v.fullTitle),
    p("og:description", v.description),
    p("og:image", v.image),
    p("og:image:width", wide ? "1200" : "512"),
    p("og:image:height", wide ? "630" : "512"),
    p("og:site_name", "ClarityPledge"),
    n("twitter:card", "summary_large_image"),
    n("twitter:url", v.fullUrl),
    n("twitter:title", v.fullTitle),
    n("twitter:description", v.description),
    n("twitter:image", v.image),
  ];
}

export function buildSeoHead({
  title,
  description = DEFAULT_DESCRIPTION,
  url,
  image = DEFAULT_IMAGE,
  type = "website",
  noIndex = false,
  profile,
  article,
}: SEOProps): SeoHeadValues {
  const fullTitle = fullTitleFor(title, profile);
  const fullUrl = url ? `${BASE_URL}${url}` : BASE_URL;
  // P1973: a stored banner or photo can be a path on this site; the tags and the article data need a full address.
  const fullImage = fullImageUrl(image, BASE_URL);

  const schemas: object[] = [organizationSchema];
  if (profile) schemas.push(profileSchema(profile, fullUrl, description));
  if (article) schemas.push(articleSchema(article, fullUrl, description, fullImage));
  if (url === "/" || !url) schemas.push(webSiteSchema);

  return {
    title: fullTitle,
    metas: metaList({ fullTitle, description, type, fullUrl, image: fullImage }),
    // A noindex page has no canonical.
    canonical: noIndex ? null : fullUrl,
    robots: noIndex ? "noindex, nofollow" : "index, follow",
    jsonLd: schemas.length === 1 ? (schemas[0] as object) : schemas,
  };
}
