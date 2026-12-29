/**
 * @file canvas-header.tsx
 * @description The canvas page's own header (R10, P1515, P1545, P1536). For a READER (and any page mounted outside the owner's route): the canvas's
 * name as the title, then the byline (whose it is, which version: a menu with several, and Compare beside it, P1613), then the one
 * line that says what the viewer is looking at: a reader's "Shared with you through ...", or a reader's "<owner> hasn't published this canvas yet.". The byline's only control is the version and Compare (a long name wraps between words, S3.6). There is no "Clarity Canvas" label (W8). A reader sees published versions only and no Draft state; the version sits beside the name with no word for "published" (X5).
 * For the OWNER, inside the route element (W8): the name, version, state, Share and Clone live in the owner's bar (canvas-owner-bar), drawn above
 * the page; this header then keeps only the status lines (Compare is in the bar, P1613). A draft has no Compare (it has no positions); its Publish lives in the bar's spot.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { Link } from 'react-router-dom';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import type { Person } from '@/app/components/compare/statement-row';
import { canvasDisplayTitle, canvasPath } from '@/lib/canvas-boxes';
import { CanvasOwnerSkeleton } from '@/app/pages/canvas-page-placeholders';
import { CanvasShareControl } from './canvas-share-control';
import { SharedIcon } from './canvas-audience';
import { ComparePicker } from './canvas-compare-picker';
import { CloneButton } from './canvas-clone-button';
import { useCanvasWorkspace } from './canvas-workspace-context';
import { CanvasVersionSlot } from './canvas-version-switcher';
import { headerRow } from './canvas-header-model';
import { isViewingDraft, type CanvasPerson, type CanvasReady } from './canvas-page-data';
import { profilePath } from '@/lib/profile-path';

interface CanvasHeaderProps {
  /** null while loading */
  ready: CanvasReady | null;
  failed: boolean;
  handle: string | undefined;
  projectTag: string | null;
  ownerIsAgent: boolean;
  identityPending: boolean;
  compare: { base: Person | null; others: CanvasPerson[]; withPerson: CanvasPerson | null };
  sharedLabel: string | null;
  /** changes the address's query (`v`, `with`, `point`, `box`); `push` and `panel` as the page's own */
  onParams: (changes: Record<string, string | null>, push?: boolean, panel?: boolean) => void;
  /** a share, unshare or access change was confirmed: read the canvas again */
  onChanged: () => void;
}

export function CanvasHeader(props: CanvasHeaderProps) {
  useLanguage();
  const { ready, failed, handle, projectTag, ownerIsAgent, identityPending, compare, sharedLabel, onParams, onChanged } = props;
  const viewingDraft = !!ready && isViewingDraft(ready);
  const { ownerBar } = useCanvasWorkspace();
  // P1613: Compare is beside the version (the bar's, or the byline's here), so this row holds only Share and Clone for an owner without the bar. Without them the row would
  // be empty, and an empty-but-present row keeps this header's bottom margin alive as a band above the first heading (the header hides itself only when it has no child at all).
  const actions = ready && !viewingDraft && !ownerBar && ready.isOwner && !ready.publishedNone && (
    <CanvasHeaderActions ready={ready} handle={handle} projectTag={projectTag} onChanged={onChanged} />
  );
  const row = headerRow({
    owner: false, drafting: false, onScreen: viewingDraft ? 'draft' : 'published', hasPublished: !!ready && ready.versions.some(v => !v.draft && v.seq !== null), hasBase: false, workspace: false,
    draftOpen: false, spot: 'nothing', busy: false, atCap: false, threadButton: false, goToDraft: false, comparable: !!compare.base && compare.others.length > 0,
  });
  return (
    <header className="mb-4 flex flex-col gap-2 empty:hidden" data-testid="canvas-header-row">
      {!ownerBar && (
        <div className="flex flex-col gap-3">
          <h1 className="break-words text-3xl font-bold text-foreground md:text-4xl" data-testid="canvas-title">{projectTag ? canvasDisplayTitle(ready?.title, projectTag) : t`Canvas`}</h1>
          {/* Founder, sixth round: Compare sits right after the canvas name, so the line reads "by <owner> · <canvas> · Compare with someone…", not across the page. */}
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-2 text-base md:text-lg" data-testid="canvas-byline">
            {ready ? (
              <CanvasByline ready={ready} handle={handle} ownerIsAgent={ownerIsAgent} identityPending={identityPending} />
            ) : (
              !failed && <CanvasOwnerSkeleton />
            )}
            {/* X5/X6: the version sits beside the name; no word for "published" (a version with no Draft tag is published). A reader of this header sees published versions only. */}
            {ready && <CanvasVersionSlot ready={ready} show={row.picker} onPick={v => onParams({ v, point: null, box: null, ...(ready.versions.some(x => x.name === v && x.draft) && { with: null }) }, true, false)} />}
            {/* P1613: Compare sits beside the version, on a published version only (the table's `compare`). */}
            {row.compare && <ComparePicker base={compare.base} others={compare.others} withPerson={compare.withPerson} onCompare={id => onParams({ with: id })} />}
          </div>
          {/* P1515: Share and Clone (the owner without the bar) in a row of their own under the byline. */}
          {actions}
        </div>
      )}
      {ready && <CanvasStatusLines ready={ready} sharedLabel={sharedLabel} viewingDraft={viewingDraft} />}
    </header>
  );
}

/** "by <owner>" with the photo. */
function CanvasByline({ ready, handle, ownerIsAgent, identityPending }: { ready: CanvasReady; handle: string | undefined; ownerIsAgent: boolean; identityPending: boolean }) {
  return (
    // ml-1 on the photo: the pledge ring draws outside it; keep it inside the gutter.
    // Phones (P1545): with no version menu the line fills the row, so the share circle sits beside it.
    <span className="ml-1 flex min-w-0 max-w-full items-center gap-2.5" data-testid="canvas-owner">
      <GravatarAvatar
        name={ready.owner.name}
        photoUrl={ready.owner.photoUrl}
        avatarColor={ready.owner.avatarColor}
        isPledger={ready.owner.hasPledged}
        isAgent={ownerIsAgent}
        identityPending={identityPending}
        size="sm"
      />
      {/* S3.6: a name wraps between words only (break-normal), never inside one. */}
      <span className="min-w-0 break-normal text-foreground sm:truncate">
        <Trans>by{' '}
        <Link
          to={profilePath(handle)}
          className="rounded-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          data-testid="canvas-owner-name"
        >
          {ready.ownerName}
        </Link></Trans>
      </span>
    </span>
  );
}

/**
 * The actions row of a published version, outside the owner's route only: Share and Clone for the owner (inside it they are in the owner's bar). A draft has none of
 * them. Compare is not here (P1613): it sits beside the version.
 */
function CanvasHeaderActions({ ready, handle, projectTag, onChanged }: {
  ready: CanvasReady;
  handle: string | undefined;
  projectTag: string | null;
  onChanged: () => void;
}) {
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 empty:hidden" data-testid="canvas-actions">
      {projectTag && (
        <CanvasShareControl
          name={projectTag}
          visibility={ready.visibility}
          generalAccess={ready.generalAccess}
          link={`${window.location.origin}${canvasPath(handle ?? '', projectTag)}`}
          entries={ready.audience}
          onChanged={onChanged}
        />
      )}
      <CloneButton ready={ready} />
    </div>
  );
}

/** A reader of an unpublished canvas, shared by the owner as a person: the "nothing published" line already names them. */
function personSharedNothing(ready: CanvasReady): boolean {
  return ready.publishedNone && !isViewingDraft(ready) && ready.via?.kind === 'person';
}

/** The lines under the title row: how the viewer reaches this canvas, why the canvas is empty. */
function CanvasStatusLines({ ready, sharedLabel, viewingDraft }: {
  ready: CanvasReady;
  sharedLabel: string | null;
  viewingDraft: boolean;
}) {
  useLanguage();
  return (
    <>
      {/* P1515: a reader's one line (the owner's Share button is in the title row above). */}
      {!ready.isOwner && (ready.via || ready.generalAccess === 'link') && !personSharedNothing(ready) && (
        <p className="flex min-w-0 items-center gap-2 text-sm text-foreground/80" data-testid="canvas-shared-with-you">
          <SharedIcon label={sharedLabel ?? t`Shared with you`} />
          <span className="min-w-0">
            {ready.via ? (
              <>
                {ready.via.kind === 'person' ? t`Shared with you by` : t`Shared with you through`}{' '}
                {ready.via.kind === 'event' && ready.via.slug ? (
                  <Link to={`/events/${ready.via.slug}`} className="rounded-sm font-medium text-blue-600 hover:text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" data-testid="canvas-shared-via">
                    {ready.via.name}
                  </Link>
                ) : (
                  <span className="font-medium text-foreground" data-testid="canvas-shared-via">{ready.via.name}</span>
                )}
              </>
            ) : (
              <span data-testid="canvas-shared-link"><Trans>Anyone with the link can see this canvas</Trans></span>
            )}
          </span>
        </p>
      )}
      {ready.publishedNone && !viewingDraft && !ready.isOwner && (
        <p className="text-sm text-muted-foreground" data-testid="canvas-nothing-published">{t`${ready.ownerName} hasn't published this canvas yet.`}</p>
      )}
      {!ready.publishedNone && ready.points.length === 0 && (
        // A published version with no points (X12: the sentence about access is gone for everyone; the boxes say the rest).
        <p className="text-sm text-muted-foreground" data-testid="canvas-empty-owner">
          <Trans>This canvas has no points yet.</Trans>
        </p>
      )}
    </>
  );
}
