/**
 * @file artifacts-header.tsx
 * @description P1545 WP3, P1782: the first row of the Artifacts page. The Canvases and Letters tabs lead (passed in as `children`),
 * then search and the blue New button of the open tab: "New letter" (asks "Who can read it?": Private: only people you send it to;
 * Public: anyone with the link; the draft's visibility is set at creation) or "New canvas" (P1536, artifacts-new-canvas.tsx).
 * The page title is for screen readers, as on Feed and Chats. Search covers both tabs. From 640px up its field sits open in the
 * row between the tabs and New (P1792); below that there is no room, so an icon opens it on a row below (P1784). Choosing a tab
 * closes search.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Globe, Lock, Plus, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { ContentVisibility } from '@/app/types';
import { NewCanvasButton } from './artifacts-new-canvas';
import { NEW_BUTTON, NewLabel } from './artifacts-new-label';
import { useMediaQuery } from '@/app/hooks/use-media-query';

/** Tailwind's sm: from here the row has room for an open search field (P1792). */
const WIDE_QUERY = '(min-width: 640px)';

const ICON_BUTTON =
  'flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

interface Props {
  /** Changes when the field should take focus again (after Clear search, whose button then disappears). */
  focusKey?: number;
  /** The tab list (its open tab's underline sits on the row's bottom border). */
  children: ReactNode;
  searchOpen: boolean;
  query: string;
  onOpenSearch: () => void;
  onCloseSearch: () => void;
  onQuery: (q: string) => void;
  /** The Letters tab is showing: only then is there a New button. */
  showNewLetter: boolean;
  /** The Canvases tab is showing: only then is there a New canvas button. */
  showNewCanvas: boolean;
  creating: boolean;
  onCreateLetter: (visibility: ContentVisibility) => void;
}

export function ArtifactsHeader({ searchOpen, query, onOpenSearch, onCloseSearch, onQuery, showNewLetter, showNewCanvas, creating, onCreateLetter, focusKey, children }: Props) {
  useLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  /** 640px up the field sits open in the row; below that it opens from an icon onto its own row (one field either way). */
  const wide = useMediaQuery(WIDE_QUERY);
  const [askOpen, setAskOpen] = useState(false);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(searchOpen);
  const wasWide = useRef(wide);
  /** Read while rendering, before a resize swaps the search control: did the reader have focus on it? */
  const heldSearch = useRef(false);
  if (typeof document !== 'undefined' && wasWide.current !== wide) {
    const a = document.activeElement;
    // the field, its ✕ buttons (all inside a role="search" box) or the search icon
    heldSearch.current = !!a && (a === openButtonRef.current || !!a.closest('[role="search"]'));
  }
  // Opening moves focus into the field; closing hands it back to the button that opened it.
  useEffect(() => {
    // Focus moves only when it fell with a removed control: a tab chosen while searching keeps its own focus, and a resize
    // across 640px hands focus to the new field only if the old one held it.
    const lost = !document.activeElement || document.activeElement === document.body;
    // a resize moves focus only when the focused control was the one taken away (not when nothing had focus)
    const resized = wasWide.current !== wide && heldSearch.current;
    if (searchOpen && (wasOpen.current ? resized : !wide)) inputRef.current?.focus();
    else if (!searchOpen && (wasOpen.current || resized) && lost) (wide ? inputRef : openButtonRef).current?.focus();
    wasOpen.current = searchOpen;
    wasWide.current = wide;
  }, [searchOpen, wide]);
  useEffect(() => {
    if (focusKey) inputRef.current?.focus();
  }, [focusKey]);

  return (
    <>
    <header data-page-header className="flex min-h-12 items-center gap-1 border-b sm:gap-2">
      <h1 className="sr-only"><Trans>Artifacts</Trans></h1>

      {/* The tabs, search and New stay on the row while searching (P1784): the field opens on its own row below. */}
      <div className="-mb-px min-w-0 flex-1 self-end">{children}</div>
      {/* 640px up: the field is always there, so nothing needs opening (P1792). */}
      {wide ? (
      <div className="relative w-44 min-w-0 shrink lg:w-64" role="search">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={e => {
            // an emptied field is no search: the open list comes back, as with ✕
            if (!e.target.value) return onCloseSearch();
            if (!searchOpen) onOpenSearch();
            onQuery(e.target.value);
          }}
          onKeyDown={e => { if (e.key === 'Escape') onCloseSearch(); }}
          placeholder={t`Search titles`}
          aria-label={t`Search artifacts by title`}
          className={`h-10 w-full min-w-0 rounded-md border border-input bg-background pl-7 text-base focus-visible:border-blue-600 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600 [&::-webkit-search-cancel-button]:hidden ${query ? 'pr-10' : 'pr-2'}`}
        />
        {query && (
          <button
            type="button"
            // the button goes with the text, so focus goes back to the field
            onClick={() => { onCloseSearch(); inputRef.current?.focus(); }}
            aria-label={t`Clear the search field`}
            className="absolute right-0 top-0 flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
      ) : (
      <button
        ref={openButtonRef}
        type="button"
        onClick={searchOpen ? onCloseSearch : onOpenSearch}
        aria-label={t`Search artifacts`}
        aria-pressed={searchOpen}
        className={`${ICON_BUTTON} ${searchOpen ? 'bg-accent text-foreground' : ''}`}
      >
        <Search className="h-5 w-5" aria-hidden="true" />
      </button>
      )}
      {showNewCanvas && <NewCanvasButton />}
      {showNewLetter && (
        <Button aria-label={t`New letter`} disabled={creating} onClick={() => setAskOpen(true)} className={NEW_BUTTON}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <NewLabel full={t`New letter`} />
        </Button>
      )}

      {/* No close animation, as ConfirmDialog (a close that lands in a hidden tab would leave the page unclickable). */}
      <Dialog open={askOpen} onOpenChange={setAskOpen}>
        <DialogContent
          hideCloseButton
          aria-describedby={undefined}
          className="w-[calc(100%-2rem)] max-w-sm rounded-xl shadow-xl sm:rounded-xl data-[state=closed]:!animate-none"
          overlayClassName="data-[state=closed]:!animate-none"
        >
          <DialogHeader>
            <DialogTitle><Trans>Who can read it?</Trans></DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Button variant="outline" disabled={creating} className="h-auto min-h-14 flex-col items-start justify-center gap-0.5 py-2" onClick={() => { setAskOpen(false); onCreateLetter('private'); }}>
              <span className="flex items-center gap-2 font-semibold"><Lock className="h-4 w-4" aria-hidden="true" /><Trans>Private</Trans></span>
              <span className="pl-6 text-sm font-normal text-muted-foreground"><Trans>Only people you send it to</Trans></span>
            </Button>
            <Button variant="outline" disabled={creating} className="h-auto min-h-14 flex-col items-start justify-center gap-0.5 py-2" onClick={() => { setAskOpen(false); onCreateLetter('public'); }}>
              <span className="flex items-center gap-2 font-semibold"><Globe className="h-4 w-4" aria-hidden="true" /><Trans>Public</Trans></span>
              <span className="pl-6 text-sm font-normal text-muted-foreground"><Trans>Anyone with the link</Trans></span>
            </Button>
            <Button variant="ghost" className="min-h-11" onClick={() => setAskOpen(false)}>
              <Trans>Cancel</Trans>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </header>
    {searchOpen && !wide && (
      <div className="relative pt-3" role="search">
        <Search className="pointer-events-none absolute left-2 top-[calc(0.75rem+1.25rem)] h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={e => onQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape') onCloseSearch(); }}
          placeholder={t`Search titles`}
          aria-label={t`Search artifacts by title`}
          className="h-10 w-full min-w-0 rounded-md border border-input bg-background pl-7 pr-10 text-base focus-visible:border-blue-600 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600 [&::-webkit-search-cancel-button]:hidden"
        />
        <button
          type="button"
          onClick={onCloseSearch}
          aria-label={t`Close search`}
          className="absolute right-0 top-3 flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    )}
    </>
  );
}
