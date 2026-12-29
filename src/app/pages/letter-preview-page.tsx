/**
 * @file letter-preview-page.tsx
 * @description P665/P673: Preview route — /letter/:docId/preview
 * Composes the same /live components as the reading page with previewMode.
 * Ratings are interactive but write to local state only (no DB calls).
 * P1379: a public doc previews as a one-to-many letter — the reader-only reveal,
 * never an author number (stored predictions for that doc are ignored).
 */

import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState, useEffect } from 'react';
import { useParams, useNavigate, type NavigateFunction } from 'react-router-dom';
import { AlertCircle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CertificatePageShell } from '@/app/components/layout/certificate-page-shell';
import { LetterCover } from '@/app/components/letters/letter-cover';
import { LetterFlowContent } from '@/app/components/letters/letter-flow-content';
import type { PointProfileOwner } from '@/app/components/social/point-card-with-links';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { useLetterReadingState } from '@/app/hooks/useLetterReadingState';
import { countTotalPoints, estimateReadingMinutes } from '@/app/utils/letter-reading-utils';
import { docStoryToSnapshot } from '@/app/utils/letter-snapshot-mapper';
import { docsService } from '@/app/data/docs-service';
import { pointsService } from '@/app/data/points-service';
import { useAuth } from '@/auth';
import { letterUsesPredictions, previewPredictionsKey } from '@/app/utils/letter-prediction-policy';
import type { LetterMode, LetterStorySnapshot } from '@/app/types';
import { ARTIFACTS_LETTERS } from '@/app/pages/artifacts/legacy-redirect-targets';

function closePreview(navigate: NavigateFunction): void {
  if (window.history.length <= 1) window.close();
  else navigate(-1);
}

export function LetterPreviewPage() {
  useLanguage();
  const { docId } = useParams<{ docId: string }>();
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();

  const [snapshots, setSnapshots] = useState<LetterStorySnapshot[]>([]);
  const [fetchState, setFetchState] = useState<'loading' | 'done' | 'not-found'>('loading');
  const [viewState, setViewState] = useState<'cover' | 'reading'>('cover');
  // P1379: the preview has no letter row, so the mode is derived from the doc —
  // public docs are always sealed as one-to-many (compose auto-selects it).
  const [letterMode, setLetterMode] = useState<LetterMode>('one-to-one');

  // Purge any legacy preview reading state on every preview load (pre-fix hygiene).
  // Preview is ephemeral — stale entries from prior sessions must never resurface.
  // Key derivation: useLetterReadingState is called with deliveryId='preview-${docId}',
  // and the hook prefixes with 'clarity-letter-reading-' → 'clarity-letter-reading-preview-${docId}'.
  // If the hook's key prefix changes, update this key to match.
  useEffect(() => {
    if (!docId) return;
    try {
      const key = `clarity-letter-reading-preview-${docId}`;
      sessionStorage.removeItem(key);
      localStorage.removeItem(key);
    } catch { /* storage unavailable */ }
  }, [docId]);

  useEffect(() => {
    if (!docId) return;
    (async () => {
      try {
        const result = await docsService.getDoc(docId);
        if (!result) {
          setFetchState('not-found');
          return;
        }

        // Fetch author positions so point-revealed phase shows the Agrees/Disagrees badge
        const allPointIds = result.stories.flatMap(s => s.story.points.map(p => p.id));
        const positionsMap = (allPointIds.length > 0 && currentUser?.id)
          ? await pointsService.getMyPositionsForPoints(allPointIds, currentUser.id)
          : new Map();

        // Inject positions into stories before building snapshots
        const enrichedStories = result.stories.map(s => ({
          ...s,
          story: {
            ...s.story,
            points: s.story.points.map(p => ({
              ...p,
              userPosition: positionsMap.get(p.id)?.position ?? null,
            })),
          },
        }));

        setSnapshots(enrichedStories.map(docStoryToSnapshot));
        setLetterMode(result.doc.visibility === 'public' ? 'one-to-many' : 'one-to-one');
        setFetchState('done');
      } catch {
        setFetchState('not-found');
      }
    })();
  }, [docId, currentUser?.id]);

  if (fetchState === 'loading') return <ClarityPageLoader />;

  if (fetchState === 'not-found' || snapshots.length === 0) {
    return (
      <main className="min-h-screen flex items-center justify-center p-4">
        <div className="text-center space-y-4">
          <p className="text-muted-foreground"><Trans>Doc not found or has no stories.</Trans></p>
          <Button variant="link" onClick={() => navigate(ARTIFACTS_LETTERS)}>
            <Trans>Back to Letters</Trans>
          </Button>
        </div>
      </main>
    );
  }

  // P956: chromeFree preview has no nav — pt clears the iOS status-bar inset (viewport-fit=cover); 0 elsewhere.
  const previewBanner = (
    <div className="sticky top-0 z-40 bg-muted border-b border-border px-4 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] flex items-center gap-2">
      <AlertCircle className="h-4 w-4 text-muted-foreground flex-shrink-0" />
      <p className="text-sm text-foreground font-medium">
        <Trans>THIS IS A PREVIEW — The receiver will see this</Trans>
      </p>
      <Button
        size="sm"
        className="ml-auto gap-1"
        onClick={() => closePreview(navigate)}
      >
        <X className="h-3.5 w-3.5" />
        <Trans>Close preview</Trans>
      </Button>
    </div>
  );

  if (viewState !== 'cover') {
    return (
      /* min-h-[100dvh] intentional — chromeFree layout has no pt offset, but
         min-h keeps the wrapper from collapsing; window scroll + pb clears FixedBottomBar.
         280px is calibrated for the rating drawer (worst case), per P794. */
      <div className="flex flex-col min-h-[100dvh]">
        {previewBanner}
        <div
          data-letter-scroll
          className="flex-1 min-h-0 overflow-y-auto live-scroll"
          style={{ overflowAnchor: 'none' }}
        >
          {/* P852 Round-H rev4.12: removed static pb-[280px]. LetterFlowContent
              now measures the active FixedBottomBar and applies its own
              phase-aware paddingBottom = drawerHeight + 8. Static 280 was
              calibrated for the worst-case rating drawer; over-padded engage/
              reveal phases. */}
          <div className="max-w-2xl mx-auto px-4">
            <LetterPreviewFlow
              docId={docId ?? ''}
              snapshots={snapshots}
              letterMode={letterMode}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {previewBanner}
      <CertificatePageShell className="min-h-screen py-6 space-y-6">
        <LetterCover
          senderName={currentUser?.name ?? t`You`}
          receiverName={t`your recipient`}
          storyCount={snapshots.length}
          pointCount={countTotalPoints(snapshots)}
          estimatedMinutes={estimateReadingMinutes(snapshots.length, countTotalPoints(snapshots))}
          mode={letterMode}
          isAuthenticated
          microcopy={t`A perspective they believe you deserve to hear.`}
          onOpen={() => setViewState('reading')}
        />
      </CertificatePageShell>
    </>
  );
}

// ============================================================================
// PREVIEW FLOW — same /live component composition as reading page (P673)
// ============================================================================

function LetterPreviewFlow({
  docId,
  snapshots,
  letterMode,
}: {
  docId: string;
  snapshots: LetterStorySnapshot[];
  letterMode: LetterMode;
}) {
  useLanguage();
  const navigate = useNavigate();

  // Read author's predictions from localStorage (written by compose page during prediction walk).
  // P1379: a one-to-many preview ignores them — a stale key must never surface an author number.
  const [previewPredictions] = useState<Map<string, number> | undefined>(() => {
    if (!letterUsesPredictions(letterMode)) return undefined;
    try {
      const raw = localStorage.getItem(previewPredictionsKey(docId));
      if (!raw) return undefined;
      return new Map(JSON.parse(raw) as [string, number][]);
    } catch {
      return undefined;
    }
  });

  const readingState = useLetterReadingState(
    `preview-${docId}`,
    '',
    snapshots,
    undefined,
    true,  // previewMode
    previewPredictions
  );

  const { state, currentPhase, nextStory } = readingState;
  const { user: currentUser } = useAuth();

  // Bug 7: Auto-advance through transition interstitial — skip it entirely
  useEffect(() => {
    if (currentPhase === 'transition') {
      nextStory();
    }
  }, [currentPhase, nextStory]);

  // Clean up localStorage predictions when preview completes
  useEffect(() => {
    if (state.isComplete) {
      localStorage.removeItem(previewPredictionsKey(docId));
    }
  }, [state.isComplete, docId]);

  // When preview completes, show a close-preview button
  if (state.isComplete) {
    return (
      <div className="text-center space-y-4 py-6">
        <p className="text-lg font-medium text-[#1A1A1A]">
          <Trans>End of preview &#10022;</Trans>
        </p>
        <p className="text-sm text-[#1A1A1A]/60">
          <Trans>This is what the receiver will experience.</Trans>
        </p>
        <Button
          onClick={() => closePreview(navigate)}
        >
          <Trans>Close preview</Trans>
        </Button>
      </div>
    );
  }

  // Preview simulates the receiver's view — show sender's actual name, not "You"
  const senderName = currentUser?.name ?? t`Someone`;
  const senderProfileOwner: PointProfileOwner = {
    id: currentUser?.id ?? '',
    name: senderName,
    avatarUrl: currentUser?.avatarUrl ?? undefined,
    avatarColor: currentUser?.avatarColor ?? undefined,
    hasPledged: currentUser?.hasPledged ?? false,
  };

  return (
    <LetterFlowContent
      snapshots={snapshots}
      senderName={senderName}
      senderProfileOwner={senderProfileOwner}
      readingState={readingState}
      letterMode={letterMode}
      showFocusHeader={false}
      renderCompletion={() => null}
    />
  );
}
