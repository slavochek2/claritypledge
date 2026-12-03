import { createContext } from "react";
import type { SeoHeadValues } from "./seo-values";

/** The build step provides one of these around a page it renders to HTML. SEO hands it the
 *  values it would otherwise write into the document. In the browser there is none (null). */
export interface SeoCollector {
  collect(values: SeoHeadValues): void;
}

export const SeoCollectorContext = createContext<SeoCollector | null>(null);
