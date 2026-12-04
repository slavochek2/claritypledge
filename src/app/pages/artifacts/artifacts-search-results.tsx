/**
 * @file artifacts-search-results.tsx
 * @description P1782: title search over every list of both Artifacts tabs. Each result names its tab and list. Loaded lists show at
 * once; "nothing matches" waits until every list has answered, and a list that failed adds the retry line.
 */
import { SectionWait } from '@/components/ui/section-wait';
import { ArtifactListSkeleton } from './artifact-list-skeleton';
import { ArtifactListRow } from './artifact-row';
import { LIST_LABEL, TAB_LABEL } from './artifacts-labels';
import type { ListData } from './use-artifacts-data';
import { ARTIFACT_TABS, TAB_LISTS, searchAll, type ArtifactList, type ArtifactRow } from './artifacts-view-model';

const ALL_LISTS = ARTIFACT_TABS.flatMap(tab => TAB_LISTS[tab].map(list => ({ tab, list })));
const PLACE = Object.fromEntries(
  ALL_LISTS.map(({ tab, list }) => [list, `${TAB_LABEL[tab]} · ${LIST_LABEL[list]}`]),
) as Record<ArtifactList, string>;

interface Props {
  lists: Record<ArtifactList, ListData>;
  query: string;
  userSlug: string | null;
  onOpen: (row: ArtifactRow) => void;
  onRefresh: () => Promise<void>;
  onClear: () => void;
}

export function ArtifactSearchResults({ lists, query, userSlug, onOpen, onRefresh, onClear }: Props) {
  const refresh = () => { void onRefresh(); };
  const all = ALL_LISTS.map(({ list }) => lists[list]);
  const waiting = all.some(l => l.pending);
  const missing = all.some(l => l.partial || l.status === 'error');
  const rows = searchAll(all.map(l => l.rows), query);

  return (
    <section aria-label="Search results" className="pt-3">
      {missing && (
        <p role="status" className="flex flex-wrap items-center gap-x-3 pb-2 text-sm text-muted-foreground">
          Some items could not be loaded.
          <button type="button" onClick={refresh} className="inline-flex min-h-10 items-center font-medium text-blue-600 hover:underline">
            Retry
          </button>
        </p>
      )}
      {waiting && rows.length > 0 && <p role="status" className="pb-2 text-sm text-muted-foreground">Loading more…</p>}
      {rows.length > 0 ? (
        <ul className="flex flex-col divide-y divide-border" aria-label="Search results">
          {rows.map(row => (
            <ArtifactListRow key={row.key} row={row} place={PLACE[row.list]} userSlug={userSlug} onOpen={onOpen} onChanged={refresh} />
          ))}
        </ul>
      ) : waiting ? (
        <SectionWait onRetry={refresh}><ArtifactListSkeleton /></SectionWait>
      ) : (
        <div className="flex flex-col items-center gap-2 px-4 py-12 text-center text-sm text-muted-foreground">
          {/* [FOUNDER DECISION: placeholder copy, as the page's other empty lines.] */}
          <p>{`No canvases or letters match “${query.trim()}”.`}</p>
          <button type="button" onClick={onClear} className="inline-flex min-h-10 items-center rounded-sm px-2 font-medium text-blue-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Clear search
          </button>
        </div>
      )}
    </section>
  );
}
