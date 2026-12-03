/**
 * P1765: the build's server-side entry. The build plugin compiles this file in a nested Vite SSR
 * build and calls renderPage / renderCmPage. It renders the app's own page components to HTML
 * (no browser, no layout) and collects the SEO values each one hands over.
 */
import type { ReactNode } from 'react';
import { prerender } from 'react-dom/static';
import { HelmetProvider } from 'react-helmet-async';
import { StaticRouter } from 'react-router-dom';
import { AuthProvider } from '@/auth';
import { SeoCollectorContext } from '@/app/components/seo-collector';
import type { SeoHeadValues } from '@/app/components/seo-values';
import { BuildRightThingLanding } from '@/app/pages/build-right-thing-landing';
import { CommunitiesPage } from '@/app/pages/communities-page';
import { ProgramPage } from '@/app/pages/program-page';
import { OldLanding2Page } from '@/app/pages/old-landing-2';
import { CoachPartnershipPage } from '@/app/pages/coach-partnership-page';
import { FullArticlePage } from '@/app/pages/full-article-page';
import { AboutPage } from '@/app/pages/about-page';
import { OffersPage } from '@/app/pages/offers-page';
import { ChiangMaiPage } from '@/app/pages/chiang-mai-page';
import { CmFilledBody } from './cm-list';
import type { CmEvent } from './cm-events';

export interface Rendered {
  html: string;
  seo: SeoHeadValues | null;
}

const PAGES: Record<string, () => ReactNode> = {
  '/builders': () => <BuildRightThingLanding />,
  '/communities': () => <CommunitiesPage />,
  '/hiring': () => <ProgramPage />,
  '/founder': () => <OldLanding2Page />,
  '/coach': () => <CoachPartnershipPage />,
  '/manifesto': () => <FullArticlePage />,
  '/about': () => <AboutPage />,
  '/pricing': () => <OffersPage />,
  '/cm': () => <ChiangMaiPage />,
};

/** Addresses this entry can render (the plugin checks it against its own list). */
export const RENDERABLE_PATHS = Object.keys(PAGES);

async function render(path: string, node: ReactNode): Promise<Rendered> {
  let seo = null as SeoHeadValues | null;
  const errors: unknown[] = [];
  const tree = (
    <HelmetProvider context={{}}>
      <SeoCollectorContext.Provider value={{ collect: (v) => { seo = v; } }}>
        <StaticRouter location={path}>
          <AuthProvider>{node}</AuthProvider>
        </StaticRouter>
      </SeoCollectorContext.Provider>
    </HelmetProvider>
  );
  const { prelude } = await prerender(tree, { onError: (e) => { errors.push(e); } });
  const html = await new Response(prelude).text();
  if (errors.length > 0) throw errors[0] instanceof Error ? errors[0] : new Error(String(errors[0]));
  return { html, seo };
}

/** The page at `path` as the app draws it (the page component only). */
export async function renderPage(path: string): Promise<Rendered> {
  const page = PAGES[path];
  if (!page) throw new Error(`no page component registered for ${path}`);
  return render(path, page());
}

/** /cm: SEO values come from the real page; the text is the calendar list, not its iframe. */
export async function renderCmPage(events: CmEvent[]): Promise<Rendered> {
  const real = await renderPage('/cm');
  const list = await render('/cm', <CmFilledBody events={events} />);
  return { html: list.html, seo: real.seo };
}
