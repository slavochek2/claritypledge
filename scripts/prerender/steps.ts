/**
 * P1765: the build step's decisions, kept apart from Vite so tests run them directly
 * (src/tests/p1765-prerender-steps.test.ts). A fixed page that cannot be drawn or is too thin
 * throws and names itself; /cm is the one soft case, and becomes the plain index.html on any failure.
 */
import { CALENDAR_ID } from '../../src/lib/chiang-mai-calendar';
import type { SeoHeadValues } from '../../src/app/components/seo-values';
import { assertHeadUntouched, fillIndexHtml } from './fill';
import { filledName } from './pages';
import { calendarUrl, fetchCalendar, readSampleCalendar, SAMPLE_NOW_MS } from './cm-fetch';
import { parseCmEvents, type CmEvent } from './cm-events';

export interface Rendered { html: string; seo: SeoHeadValues | null }
export interface Entry {
  renderPage(path: string): Promise<Rendered>;
  renderCmPage(events: CmEvent[]): Promise<Rendered>;
  RENDERABLE_PATHS: string[];
}

export interface PrerenderOptions {
  /** Test seam: the calendar text and clock to use instead of reading the network or the sample. */
  calendar?: () => Promise<{ ics: string; nowMs: number }>;
}

async function defaultCalendar(): Promise<{ ics: string; nowMs: number }> {
  if (process.env.VERCEL_ENV === 'production') {
    return { ics: await fetchCalendar(calendarUrl(CALENDAR_ID)), nowMs: Date.now() };
  }
  return { ics: readSampleCalendar(), nowMs: SAMPLE_NOW_MS };
}

/** The filled copy of one fixed page. Throws, naming the page, on any problem. */
export async function fillFixedPage(entry: Entry, plain: string, path: string): Promise<{ html: string; rendered: string }> {
  const name = filledName(path);
  let page: Rendered;
  try {
    page = await entry.renderPage(path);
  } catch (err) {
    throw new Error(`[prerender] ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const html = fillIndexHtml(plain, { name, path, seo: page.seo, bodyHtml: page.html });
  assertHeadUntouched(plain, html, name);
  return { html, rendered: page.html };
}

/** The filled /cm, or null (with one warning line) when it cannot be made. */
export async function fillCm(entry: Entry, plain: string, options: PrerenderOptions = {}): Promise<string | null> {
  try {
    const { ics, nowMs } = await (options.calendar ?? defaultCalendar)();
    const events = parseCmEvents(ics, nowMs);
    if (events.length === 0) throw new Error('no event passed the rules');
    const page = await entry.renderCmPage(events);
    const filled = fillIndexHtml(plain, { name: 'cm', path: '/cm', seo: page.seo, bodyHtml: page.html, minChars: 0 });
    assertHeadUntouched(plain, filled, 'cm');
    return filled;
  } catch (err) {
    console.warn(`[prerender] /cm left plain: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** What dist/filled/cm.html holds: the filled page, or the plain index.html bytes so the /cm rewrite never 404s. */
export async function cmFile(entry: Entry, plain: string, options: PrerenderOptions = {}): Promise<{ bytes: string; filled: boolean }> {
  const filled = await fillCm(entry, plain, options);
  return filled === null ? { bytes: plain, filled: false } : { bytes: filled, filled: true };
}
