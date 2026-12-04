/**
 * P1765: the build step's decisions, kept apart from Vite so tests run them directly
 * (src/tests/p1765-prerender-steps.test.ts). A page that cannot be drawn or is too thin
 * throws and names itself.
 */
import type { SeoHeadValues } from '../../src/app/components/seo-values';
import { assertHeadUntouched, fillIndexHtml } from './fill';
import { filledName, minChars } from './pages';

export interface Rendered { html: string; seo: SeoHeadValues | null }
export interface Entry {
  renderPage(path: string): Promise<Rendered>;
  RENDERABLE_PATHS: string[];
}

/** The filled copy of one page. Throws, naming the page, on any problem. */
export async function fillFixedPage(entry: Entry, plain: string, path: string): Promise<{ html: string; rendered: string }> {
  const name = filledName(path);
  let page: Rendered;
  try {
    page = await entry.renderPage(path);
  } catch (err) {
    throw new Error(`[prerender] ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const html = fillIndexHtml(plain, { name, path, seo: page.seo, bodyHtml: page.html, minChars: minChars(path) });
  assertHeadUntouched(plain, html, name);
  return { html, rendered: page.html };
}
