/**
 * @file CanvasSourceLine.tsx
 * @description P1779 founder UAT: a canvas point in a call names where it comes from, in one small line above the
 * whole card (above the other person's position too, since it is about the point): the canvas, its version and the
 * box. The canvas grid icon is the chat's canvas card's. A tap opens the canvas at that version; the call keeps going.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { Link } from 'react-router-dom';
import { ChevronRight, LayoutGrid } from 'lucide-react';
import { canvasDisplayTitle } from '@/lib/canvas-boxes';
import { newestPublishedHref, publishedViewHref } from '@/lib/canvas-hrefs';
import { boxTitle } from '@/app/data/call-listening-canvas';

export interface CanvasSource {
  name: string;
  title?: string | null;
  box?: string | null;
  versionName?: string | null;
  versionSeq?: number | null;
  ownerSlug?: string | null;
}

export function CanvasSourceLine({ source }: { source: CanvasSource }) {
  useLanguage();
  const parts = [
    canvasDisplayTitle(source.title, source.name),
    source.versionSeq ? `v${source.versionSeq}` : null,
    boxTitle(source.box) || null,
  ].filter(Boolean);
  const label = parts.join(' · ');
  const body = (
    <>
      <LayoutGrid className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{label}</span>
    </>
  );
  if (!source.ownerSlug) {
    return <div data-testid="listening-canvas-source" className="flex min-w-0 items-center gap-1.5 px-1 text-xs text-muted-foreground">{body}</div>;
  }
  const href = source.versionName
    ? publishedViewHref(source.ownerSlug, source.name, source.versionName)
    : newestPublishedHref(source.ownerSlug, source.name);
  return (
    <Link
      to={href}
      data-testid="listening-canvas-source"
      aria-label={t`Open the canvas: ${label}`}
      className="flex min-h-10 min-w-0 items-center gap-1.5 rounded px-1 text-xs text-muted-foreground hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      {body}
      <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    </Link>
  );
}
