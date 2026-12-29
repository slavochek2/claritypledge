import { useLanguage } from "@/i18n/use-language";
import { useEffect } from "react";
import { applyNoIndex, clearFilledHead, restoreDefaultHead } from "./seo-head";

/** Marks the page noindex with no canonical while mounted, and restores the default head on
 *  unmount. For pages that have no `SEO` of their own. Changes no title or visible text. */
export function NoIndex() {
  useLanguage();
  useEffect(() => {
    clearFilledHead();
    applyNoIndex();
    return restoreDefaultHead;
  }, []);
  return null;
}
