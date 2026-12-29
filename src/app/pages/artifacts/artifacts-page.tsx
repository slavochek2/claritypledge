/**
 * @file artifacts-page.tsx
 * @description P1545 WP3: the Artifacts page (route /artifacts), split by kind.
 *
 * Tabs Letters | Canvases (`?tab=letters|canvases`, default letters, replace history); inside Letters a filter
 * Drafts · Sent · Received (`&list=`, default drafts), inside Canvases Drafts · Mine · Shared with me (default mine; P1536 W5). One list
 * at a time; title search covers every list of both tabs (P1782, artifacts-search-results.tsx). One row per item; the row body is not a link, its buttons act (a "…", a
 * secondary and a primary; see artifact-row-actions.tsx) and a sent row opens in place to show who it went to. Old `tab=yours|shared&type=` links are rewritten in place. The data and every rule live in
 * artifacts-view-model.ts and use-artifacts-data.ts; this file is layout and wiring.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Video } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/auth';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { ArtifactListSkeleton } from './artifact-list-skeleton';
import { SectionWait } from '@/components/ui/section-wait';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { PageFrame } from '@/app/components/layout/page-header';
import { docsService } from '@/app/data/docs-service';
import { clearSenderNewForDelivery, markDeliveryRead } from '@/app/data/letters-service';
import { canvasService } from '@/app/data/canvas-service';
import { useOpenLiveInvite, type OpenLiveInvite } from '@/app/hooks/useOpenLiveInvite';
import { ARTIFACTS_READ_EVENT } from '@/app/hooks/useUnreadSharedCount';
import type { ContentVisibility } from '@/app/types';
import { ArtifactsHeader } from './artifacts-header';
import { LIST_LABEL, TAB_LABEL } from './artifacts-labels';
import { ArtifactSearchResults } from './artifacts-search-results';
import { ArtifactListRow } from './artifact-row';
import { useArtifactsData, type ListData } from './use-artifacts-data';
import {
  ARTIFACT_TABS,
  DEFAULT_LIST,
  TAB_LISTS,
  listHasDot,
  listParam,
  resolveArtifactsLocation,
  tabHasDot,
  type ArtifactList,
  type ArtifactRow,
  type ArtifactTab,
  type ArtifactsModel,
} from './artifacts-view-model';

const TAB_TRIGGER =
  'min-h-11 rounded-none border-b-2 border-transparent px-2.5 py-3 text-sm min-[360px]:text-base sm:px-4 data-[state=active]:border-blue-600 data-[state=active]:text-blue-600 data-[state=active]:shadow-none';

export function ArtifactsPage() {
  const navigate = useNavigate();
  const { user, isLoading, sessionChecked } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const here = useLocation();
  const location = resolveArtifactsLocation(searchParams);

  // An old `tab=yours|shared&type=` link is rewritten to the new scheme, replacing history. It already renders the
  // right list (the location above reads it), so there is no flash.
  useEffect(() => {
    if (location.legacy) setSearchParams(location.canonical, { replace: true });
  }, [location.legacy, location.canonical, setSearchParams]);

  useEffect(() => {
    if (!sessionChecked || isLoading) return;
    // The whole address comes back after sign-in, so a link to Sent or Shared with me lands on that list.
    if (!user) navigate(`/login?redirect=${encodeURIComponent(here.pathname + here.search)}`, { replace: true });
  }, [user, isLoading, sessionChecked, navigate, here.pathname, here.search]);

  if (!sessionChecked || isLoading) return <ClarityPageLoader />;
  if (!user) return null;

  return (
    <ArtifactsView
      userId={user.id}
      userSlug={user.slug ?? null}
      tab={location.tab}
      list={location.list}
      setParams={setSearchParams}
    />
  );
}

interface ViewProps {
  userId: string;
  userSlug: string | null;
  tab: ArtifactTab;
  list: ArtifactList;
  setParams: ReturnType<typeof useSearchParams>[1];
}

function ArtifactsView({ userId, tab, list, userSlug, setParams }: ViewProps) {
  useLanguage();
  const navigate = useNavigate();
  const { invite } = useOpenLiveInvite();
  const [searchOpen, setSearchOpen] = useState(false);
  // Search covers both tabs, so an open search needs the canvases too.
  const data = useArtifactsData(userId, userSlug, tab === 'canvases' || searchOpen);
  const [query, setQuery] = useState('');
  const [focusKey, setFocusKey] = useState(0);
  const [creating, setCreating] = useState(false);
  // Keys opened on this page: the unread dot clears at once, before the server answers.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());

  // URL writes REPLACE (as /feed, /stake and the old Letters page): Back leaves the page. The default list of a tab
  // is the bare tab URL (the bare `/artifacts` itself is Canvases > Mine; letter flows name `?tab=letters`).
  const update = useCallback(
    (next: { tab: ArtifactTab; list?: ArtifactList }) => {
      setParams(
        prev => {
          const params = new URLSearchParams(prev);
          params.set('tab', next.tab);
          if (next.list && next.list !== DEFAULT_LIST[next.tab]) params.set('list', listParam(next.list));
          else params.delete('list');
          return params;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
  };

  // Radix fires onValueChange twice per click (focus + click); writing the same tab is a no-op below.
  const handleTab = (value: string) => {
    const next: ArtifactTab = value === 'canvases' ? 'canvases' : 'letters';
    if (next === tab) return;
    // A tab chosen while searching means "show me this tab" (P1784): search closes.
    closeSearch();
    update({ tab: next });
  };

  const handleCreateLetter = async (visibility: ContentVisibility) => {
    setCreating(true);
    try {
      const doc = await docsService.createDoc(visibility);
      navigate(`/letters/drafts/${doc.id}`);
    } catch {
      toast.error(t`Couldn't create draft.`);
      setCreating(false);
    }
  };

  // Opening an item with something new marks it read (received letters: the delivery; canvases: the artifact read state;
  // sent letters: the sender's seen mark and the explain-backs on each new delivery),
  // then tells the nav badge to re-read. The navigation itself is the row link's.
  const handleOpen = (row: ArtifactRow) => {
    if (!(row.unread || row.hasNew) || opened.has(row.key)) return;
    setOpened(prev => new Set(prev).add(row.key));
    let done: Promise<void> | null = null;
    if (row.state === 'sent') {
      // Details: clear the sender's "new" on every delivery that has some (the overview is handed who they were).
      done = Promise.all((row.ref.newDeliveryIds ?? []).map(id => clearSenderNewForDelivery(id))).then(() => undefined);
    } else if (row.state === 'received-letter' && row.ref.deliveryId) done = markDeliveryRead(row.ref.deliveryId);
    else if (row.state === 'received-canvas' && row.ref.ownerId && row.ref.canvasName) {
      done = canvasService.markCanvasRead(row.ref.ownerId, row.ref.canvasName);
    }
    if (!done) return;
    done.then(
      () => window.dispatchEvent(new Event(ARTIFACTS_READ_EVENT)),
      () => {
        // Roll back: the unread state returns and the next open retries.
        setOpened(prev => {
          const next = new Set(prev);
          next.delete(row.key);
          return next;
        });
        toast.error(t`Failed to mark as read`);
      },
    );
  };

  // Drop a key from the override once the server reports that row read: a later re-share must show unread again.
  const serverRows = useMemo(
    () => [...data.lists.sent.rows, ...data.lists.received.rows, ...data.lists.shared.rows],
    [data.lists.sent.rows, data.lists.received.rows, data.lists.shared.rows],
  );
  useEffect(() => {
    if (opened.size === 0) return;
    const serverRead = new Set(serverRows.filter(r => !r.unread && !r.hasNew).map(r => r.key));
    const confirmed = [...opened].filter(k => serverRead.has(k));
    if (confirmed.length === 0) return;
    setOpened(prev => {
      const next = new Set(prev);
      for (const k of confirmed) next.delete(k);
      return next;
    });
  }, [serverRows, opened]);

  const withOpened = useCallback(
    (rows: ArtifactRow[]) => rows.map(r => (opened.has(r.key) ? { ...r, unread: false, hasNew: false } : r)),
    [opened],
  );
  const lists = useMemo<Record<ArtifactList, ListData>>(
    () => ({
      drafts: data.lists.drafts,
      'canvas-drafts': data.lists['canvas-drafts'],
      sent: { ...data.lists.sent, rows: withOpened(data.lists.sent.rows) },
      received: { ...data.lists.received, rows: withOpened(data.lists.received.rows) },
      mine: data.lists.mine,
      shared: { ...data.lists.shared, rows: withOpened(data.lists.shared.rows) },
    }),
    [data.lists, withOpened],
  );
  // The dots read the same rows the lists show, so an item opened here clears its dot, its chip's and its tab's at once.
  // The live invite carries its own dot above the tabs and is not counted in either list.
  const model = useMemo<ArtifactsModel>(
    () => ({
      drafts: lists.drafts.rows,
      sent: lists.sent.rows,
      received: lists.received.rows,
      'canvas-drafts': lists['canvas-drafts'].rows,
      mine: lists.mine.rows,
      shared: lists.shared.rows,
    }),
    [lists],
  );

  return (
    <main aria-label={t`Artifacts`} className="min-h-screen">
      {/* The bottom padding clears the phone tab bar (4rem) plus the home-indicator inset, with air to spare. */}
      <PageFrame size="reading" className="pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-8">
        {/* Capped so the unread dot at each row's right edge stays near the content on wide screens. */}
        <div className="max-w-3xl">
        {/* The live invite sits above both tabs: it is a session to join, not an item of either list. */}
        {invite && !invite.closedAt && <LiveInviteRow invite={invite} />}

        <Tabs value={tab} onValueChange={handleTab}>
          {/* Not sticky: the row and the filter scroll together, as on Feed and Chats. */}
          <ArtifactsHeader
            searchOpen={searchOpen}
            query={query}
            onOpenSearch={() => setSearchOpen(true)}
            onCloseSearch={closeSearch}
            onQuery={setQuery}
            focusKey={focusKey}
            showNewLetter={tab === 'letters'}
            showNewCanvas={tab === 'canvases'}
            creating={creating}
            onCreateLetter={visibility => void handleCreateLetter(visibility)}
          >
            <TabsList className="h-auto justify-start rounded-none bg-transparent p-0">
              {ARTIFACT_TABS.map(t => {
                const dot = tabHasDot(t, model);
                return (
                  <TabsTrigger
                    key={t}
                    value={t}
                    aria-label={dot ? `${TAB_LABEL[t]}, new` : TAB_LABEL[t]}
                    className={`${TAB_TRIGGER} gap-2`}
                    // The open tab fires no value change, yet choosing it while searching still means "show me this tab".
                    onClick={() => { if (searchOpen) closeSearch(); }}
                  >
                    {TAB_LABEL[t]}
                    {dot && <Dot testId={`tab-dot-${t}`} />}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </ArtifactsHeader>

          {/* Results sit inside the open tab's panel, so every visible tab keeps the panel it names. */}
          {ARTIFACT_TABS.map(t => (
            <TabsContent key={t} value={t} className="mt-0">
              {searchOpen && query.trim() ? (
                <ArtifactSearchResults
                  lists={lists}
                  query={query}
                  userSlug={userSlug}
                  onOpen={handleOpen}
                  onRefresh={data.refresh}
                  onClear={() => { setQuery(''); setFocusKey(k => k + 1); }}
                />
              ) : (
                <>
                  <ListFilter
                    tab={t}
                    value={list}
                    model={model}
                    onChange={next => update({ tab: t, list: next })}
                  />
                  <ListBody
                    list={list}
                    data={lists[list]}
                    userSlug={userSlug}
                    onOpen={handleOpen}
                    onRefresh={data.refresh}
                  />
                </>
              )}
            </TabsContent>
          ))}
        </Tabs>
        </div>
      </PageFrame>
    </main>
  );
}

/** Unread is a mark, not a count of items: a dot, as the nav badges mark it. */
function Dot({ testId }: { testId: string }) {
  return <span data-testid={testId} aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-blue-600" />;
}

function dotLabel(list: ArtifactList): string {
  return list === 'sent' ? t`${LIST_LABEL[list]}, new activity` : t`${LIST_LABEL[list]}, unread`;
}

/** The lists of the current tab, one at a time. */
function ListFilter({
  tab, value, model, onChange,
}: { tab: ArtifactTab; value: ArtifactList; model: ArtifactsModel; onChange: (v: ArtifactList) => void }) {
  useLanguage();
  return (
    <div role="group" aria-label={t`${TAB_LABEL[tab]} lists`} className="flex flex-wrap gap-2 py-3">
      {TAB_LISTS[tab].map(l => {
        const on = l === value;
        const dot = listHasDot(l, model[l]);
        return (
          <button
            key={l}
            type="button"
            aria-pressed={on}
            aria-label={dot ? dotLabel(l) : undefined}
            onClick={() => onChange(l)}
            className={`inline-flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              on
                ? 'border-blue-600 bg-blue-50 text-blue-700'
                : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground'
            }`}
          >
            {LIST_LABEL[l]}
            {dot && <Dot testId={`list-dot-${l}`} />}
          </button>
        );
      })}
    </div>
  );
}

interface ListProps {
  list: ArtifactList;
  data: ListData;
  userSlug: string | null;
  onOpen: (row: ArtifactRow) => void;
  onRefresh: () => Promise<void>;
}

function ListBody({ list, data, userSlug, onOpen, onRefresh }: ListProps) {
  useLanguage();
  const refresh = () => { void onRefresh(); };

  if (data.status === 'loading' || data.status === 'error') {
    return (
      <div>
        {data.status === 'loading' ? (
          <SectionWait onRetry={refresh}><ArtifactListSkeleton /></SectionWait>
        ) : (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            <p className="text-sm text-muted-foreground">
              {list === 'received' || list === 'shared'
                ? t`Something went wrong loading what was shared with you.`
                : t`Something went wrong loading your artifacts.`}
            </p>
            <Button variant="outline" onClick={refresh} className="min-h-10"><Trans>Retry</Trans></Button>
          </div>
        )}
      </div>
    );
  }

  const { rows } = data;

  return (
    <div>
      {data.partial && (
        <p role="status" className="flex flex-wrap items-center gap-x-3 pb-2 text-sm text-muted-foreground">
          <Trans>Some items could not be loaded.</Trans>
          <button type="button" onClick={refresh} className="inline-flex min-h-10 items-center font-medium text-blue-600 hover:underline">
            <Trans>Retry</Trans>
          </button>
        </p>
      )}
      {data.pending && (
        // [FOUNDER DECISION: "Loading more…" copy is a placeholder.]
        <p role="status" className="pb-2 text-sm text-muted-foreground"><Trans>Loading more…</Trans></p>
      )}
      {rows.length === 0 ? (
        data.pending ? null : <EmptyLine list={list} />
      ) : (
        <ul className="flex flex-col divide-y divide-border" aria-label={LIST_LABEL[list]}>
          {rows.map(row => (
            <ArtifactListRow key={row.key} row={row} userSlug={userSlug} onOpen={onOpen} onChanged={refresh} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** [FOUNDER DECISION: all empty-state copy is a placeholder.] */
function EmptyLine({ list }: { list: ArtifactList }) {
  const box = 'flex flex-col items-center gap-2 px-4 py-12 text-center text-sm text-muted-foreground';
  switch (list) {
    case 'received':
    case 'shared':
      return <p className={box}><Trans>Nothing has been shared with you yet.</Trans></p>;
    case 'sent':
      return <p className={box}><Trans>No letters sent yet.</Trans></p>;
    case 'mine':
      return <p className={box}><Trans>No canvases here yet.</Trans></p>;
    case 'canvas-drafts':
      return <p className={box}><Trans>No canvas drafts.</Trans></p>;
    case 'drafts':
      return (
        <p className={box}>
          <Trans>Nothing here yet. Use <span className="sm:hidden">New</span>
          <span className="hidden sm:inline">New letter</span> to start a letter.</Trans>
        </p>
      );
  }
}

/** P703: the open live invite, above both tabs; it disappears when the session closes. */
function LiveInviteRow({ invite }: { invite: OpenLiveInvite }) {
  useLanguage();
  const navigate = useNavigate();
  return (
    <div data-testid="live-invite-row" className="mb-2 flex items-center gap-3 rounded-lg border bg-blue-500/5 p-3">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white" aria-hidden="true">
        <Video className="h-[18px] w-[18px]" />
      </span>
      <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-blue-600" role="img" aria-label={t`Unread`} />
      <p className="min-w-0 flex-1 text-sm font-semibold text-foreground line-clamp-2">
        <span className="font-medium">{invite.authorName || t`Someone`}</span>
        {t` invited you to verify `}
        <span className="italic">{invite.storyTitle || t`a story`}</span>
      </p>
      <Button size="sm" className="min-h-10 shrink-0" onClick={() => navigate(`/live/${invite.code}`)}>
        <Trans>Join</Trans>
      </Button>
    </div>
  );
}
