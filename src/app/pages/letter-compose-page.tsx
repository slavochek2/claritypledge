/**
 * @file letter-compose-page.tsx
 * @description P661: Letter composition orchestrator — replaces the 4-step wizard.
 * Flow: receiver modal → prediction walk → review → seal → confirmation.
 * P1379: a one-to-many (public) letter skips the prediction walk entirely:
 * compose → seal-confirm → seal (predictions = []) → confirmation.
 * Route: /letter/:docId/compose
 */

import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { Sparkles } from 'lucide-react';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/auth';
import { docsService } from '@/app/data/docs-service';
import * as lettersService from '@/app/data/letters-service';
import { invokeLetterEmails } from '@/lib/letter-emails';
import { analytics } from '@/lib/mixpanel';
import { useGoBack } from '@/app/hooks/use-go-back';
import { LetterReceiverModal, type ReceiverSetupResult } from '@/app/components/letters/letter-receiver-modal';
import { LetterPredictionWalk } from '@/app/components/letters/letter-prediction-walk';
import { LetterReviewScreen } from '@/app/components/letters/letter-review-screen';
import { LetterSealConfirmCard } from '@/app/components/letters/letter-seal-confirm-card';
import { LetterSealConfirmation } from '@/app/components/letters/letter-seal-confirmation';
import { pointsService } from '@/app/data/points-service';
import { persistDefaultPointOrders } from '@/app/utils/compose-default-point-order';
import {
  composePhaseAfterSetup,
  letterUsesPredictions,
  previewPredictionsKey,
  sealGuardError,
} from '@/app/utils/letter-prediction-policy';
import type { ClarityDoc, DocStory, LetterMode } from '@/app/types';
import { ARTIFACTS_LETTERS_DRAFTS } from '@/app/pages/artifacts/legacy-redirect-targets';
import { useSealedLetter } from '@/app/hooks/use-sealed-letter';

type ComposePhase = 'modal' | 'predict' | 'review' | 'seal-confirm' | 'sealing' | 'confirmation';

export function LetterComposePage() {
  useLanguage();
  const { docId } = useParams<{ docId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  // Closing the receiver modal or the prediction walk returns the way the author came (a POP when the draft
  // opened compose), so the draft's own Back does not land on compose again. Cold arrival: the draft, replaced.
  const backToDoc = useGoBack(`/letters/drafts/${docId ?? ''}`);

  // Check if receiver setup was passed via route state (from modal on doc page)
  const routeState = location.state as {
    mode?: LetterMode;
    emails?: string[];
    receiverName?: string;
    recipients?: Array<{ email: string; name: string; profileId?: string }>;
    /** Set by the doc page when it opens compose: the entry below is then the doc. */
    fromDoc?: boolean;
  } | null;

  // Data loading
  const [doc, setDoc] = useState<ClarityDoc | null>(null);
  const [stories, setStories] = useState<DocStory[]>([]);
  const [fetchState, setFetchState] = useState<'loading' | 'done' | 'not-found'>('loading');

  // Orchestrator state — skip modal if route state provided
  const [phase, setPhase] = useState<ComposePhase>(
    routeState?.mode ? composePhaseAfterSetup(routeState.mode) : 'modal'
  );
  const [mode, setMode] = useState<LetterMode | null>(routeState?.mode ?? null);
  const [emails, setEmails] = useState<string[]>(routeState?.emails ?? []);
  const [receiverName, setReceiverName] = useState(routeState?.receiverName ?? '');
  const [recipientsList, setRecipientsList] = useState<Array<{ email: string; name: string; profileId?: string }>>(
    routeState?.recipients ?? []
  );
  const [predictions, setPredictions] = useState<Map<string, number>>(new Map());
  const [sealing, setSealing] = useState(false);
  // P1650: the sealed letter's id and the recipients whose letter card was not posted to chat (sealed and sent regardless).
  const { sealed, markSealed } = useSealedLetter();
  const sealingRef = useRef(false);
  // P952: author-chosen response intensity; default 'off'
  const [responsesMode, setResponsesMode] = useState<'off' | 'invite'>('off');

  const isPrivateDoc = doc?.visibility === 'private';

  // Load doc + stories
  useEffect(() => {
    if (!docId) return;
    (async () => {
      try {
        const result = await docsService.getDoc(docId);
        if (!result) {
          setFetchState('not-found');
          return;
        }

        // P713: Enrich points with author's existing positions so buttons preselect on load.
        const allPointIds = result.stories.flatMap(s => s.story.points.map(p => p.id));
        const positionsMap = (allPointIds.length > 0 && user?.id)
          ? await pointsService.getMyPositionsForPoints(allPointIds, user.id)
          : new Map();

        const enrichedStories = result.stories.map(s => {
          const hiddenIds = Array.isArray(s.point_config?.hidden)
            ? new Set(s.point_config.hidden)
            : null;
          let points = s.story.points
            .filter(p => !hiddenIds || !hiddenIds.has(p.id))
            .map(p => ({
              ...p,
              userPosition: positionsMap.get(p.id)?.position ?? null,
            }));
          if (Array.isArray(s.point_config?.order) && s.point_config.order.length > 0) {
            const orderMap = new Map(s.point_config.order.map((id, i) => [id, i]));
            points = [...points].sort((a, b) =>
              (orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER)
            );
          }
          return {
            ...s,
            story: { ...s.story, points },
          };
        });

        setDoc(result.doc);
        setStories(enrichedStories as DocStory[]);
        setFetchState('done');
      } catch {
        setFetchState('not-found');
      }
    })();
  }, [docId, user?.id]);

  // Edge case: doc has no stories
  useEffect(() => {
    if (fetchState === 'done' && doc && stories.length === 0) {
      toast.error(t`Add stories before composing a letter`);
      navigate(`/d/${docId}`, { replace: true });
    }
  }, [fetchState, doc, stories.length, docId, navigate]);

  // Public docs: skip the mode picker modal. P1379: one-to-many also skips the
  // prediction walk and goes straight to the seal-confirm card.
  useEffect(() => {
    if (fetchState !== 'done' || !doc) return;
    if (phase !== 'modal') return; // already past modal
    if (doc.visibility === 'public') {
      setMode('one-to-many');
      setPhase(composePhaseAfterSetup('one-to-many'));
    }
  }, [fetchState, doc, phase]);

  // P1379: a one-to-many letter has no author predictions. Drop any stale preview
  // key left by an earlier compose of this doc so the preview never shows an old
  // author number.
  useEffect(() => {
    if (!docId || !mode || letterUsesPredictions(mode)) return;
    try {
      localStorage.removeItem(previewPredictionsKey(docId));
    } catch {
      // storage unavailable (private mode) — nothing stored to clear
    }
  }, [docId, mode]);

  const handleReceiverSubmit = useCallback((result: ReceiverSetupResult) => {
    setMode(result.mode);
    setEmails(result.emails);
    setRecipientsList(result.recipients);
    // For prediction walk: single recipient → their name, 2+ → empty (triggers "readers" fallback)
    const derivedName = result.recipients.length === 1 ? result.recipients[0].name : '';
    setReceiverName(derivedName);
    setPhase(composePhaseAfterSetup(result.mode));
  }, []);

  const handlePredict = useCallback((storyId: string, value: number) => {
    setPredictions((prev) => {
      const next = new Map(prev);
      next.set(storyId, value);
      return next;
    });
  }, []);

  // Persist predictions to localStorage so preview page can show author's numbers
  useEffect(() => {
    if (!docId || predictions.size === 0) return;
    localStorage.setItem(
      previewPredictionsKey(docId),
      JSON.stringify([...predictions])
    );
  }, [docId, predictions]);

  const handleSeal = useCallback(async () => {
    if (!docId || !user?.id || !mode) return;
    if (sealingRef.current) return;

    // Guard: all stories must have predictions (one-to-one only — P1379)
    const guardError = sealGuardError(mode, predictions.size, stories.length);
    if (guardError) {
      toast.error(guardError);
      return;
    }

    sealingRef.current = true;
    setSealing(true);
    try {
      // P837: Persist the composer's displayed point order for any story whose
      // point_config.order is empty/missing, so the sealed snapshot inherits
      // the same leading-point the author saw. Fails closed — no half-sealed
      // state if any updatePointConfig write fails.
      // P1427: `order` is merged into the CURRENT point_config, never the copy
      // loaded with this page — a point hidden in another tab stays hidden.
      await persistDefaultPointOrders(docId, stories, docsService);

      // 1. Create draft letter
      const letter = await lettersService.createLetter(docId, user.id, mode);

      // 2. Build predictions array for RPC (always [] for one-to-many — P1379)
      const predictionsArray = letterUsesPredictions(mode)
        ? Array.from(predictions.entries()).map(([story_id, prediction]) => ({
            story_id,
            prediction,
          }))
        : [];

      // 3. Build deliveries array for 1-to-1 — each recipient gets their own name
      const deliveriesArray = mode === 'one-to-one'
        ? (recipientsList.length > 0
            ? recipientsList.map((r) =>
                // P878: picker-selected recipient — address by profile_id; the seal RPC
                // resolves the email in-DB (AD-6).
                r.profileId
                  ? { receiver_profile_id: r.profileId, receiver_name: r.name || undefined }
                  : { receiver_email: r.email, receiver_name: r.name || undefined })
            : emails.map((email) => ({ receiver_email: email, receiver_name: receiverName || undefined })))
        : [];

      // 4. Seal (atomic: snapshot + deliveries + predictions + responses_mode)
      const result = await lettersService.sealLetter(letter.id, predictionsArray, deliveriesArray, responsesMode);

      if (!result.success) {
        toast.error(result.error || t`Failed to seal letter`);
        sealingRef.current = false;
        setSealing(false);
        return;
      }

      // 5. Fire-and-forget email notifications
      invokeLetterEmails(letter.id);

      analytics.track('letter_sealed', {
        letter_id: letter.id,
        doc_id: docId,
        mode,
        recipient_count: mode === 'one-to-one' ? emails.length : 0,
        story_count: stories.length,
        prediction_count: predictionsArray.length,
      });

      markSealed(letter.id, result.skipped);
      // The not-sent-to-chat line stays on the confirmation screen only (it persists there); the toast is the plain message.
      toast.success(mode === 'one-to-many' ? t`Letter sealed!` : t`Letter sealed and sent!`);
      setPhase('confirmation');
    } catch (err) {
      console.error('Seal failed:', err);
      toast.error(t`Something went wrong. Please try again.`);
      sealingRef.current = false;
      setSealing(false);
    }
  }, [docId, user?.id, mode, predictions, emails, receiverName, recipientsList, stories, responsesMode, markSealed]);

  const handlePredictionComplete = useCallback(() => {
    // P1379: route on MODE. Only one-to-one reaches the walk now; a one-to-one letter
    // from a PUBLIC doc still gets the seal-confirm card (P952 AD-5), private → review.
    if (mode === 'one-to-many' || doc?.visibility === 'public') {
      // P952 AD-5: show seal-confirm card so author can set responses_mode before sending
      setPhase('seal-confirm');
    } else {
      setPhase('review');
    }
  }, [mode, doc?.visibility]);

  // Loading / not-found
  if (fetchState === 'loading') {
    return <ClarityPageLoader />;
  }

  if (fetchState === 'done' && doc && stories.length === 0) {
    return <ClarityPageLoader />;
  }

  if (fetchState === 'not-found' || !doc) {
    return (
      <main className="min-h-screen flex items-center justify-center p-4">
        <div className="text-center space-y-4">
          <p className="text-muted-foreground"><Trans>Doc not found or you don&apos;t have access.</Trans></p>
          <Button variant="link" onClick={() => navigate(ARTIFACTS_LETTERS_DRAFTS)}>
            <Trans>Back to Docs</Trans>
          </Button>
        </div>
      </main>
    );
  }

  // Phase: Modal (receiver setup)
  if (phase === 'modal') {
    return (
      <>
        <LetterReceiverModal
          open={true}
          onOpenChange={(open) => {
            if (!open) backToDoc();
          }}
          isPrivateDoc={isPrivateDoc}
          docId={docId ?? ''}
          storyCount={stories.length}
          onSubmit={handleReceiverSubmit}
        />
      </>
    );
  }

  // Phase: Prediction walk (full-screen)
  if (phase === 'predict') {
    const promptName = mode === 'one-to-many' ? '' : receiverName;
    return (
      <LetterPredictionWalk
        stories={stories}
        receiverName={promptName}
        predictions={predictions}
        onPredict={handlePredict}
        onComplete={handlePredictionComplete}
        onClose={backToDoc}
        isPublicDoc={doc.visibility === 'public'}
      />
    );
  }

  // Phase: Seal confirm (public doc — author sets responses_mode before sending)
  if (phase === 'seal-confirm') {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <LetterSealConfirmCard
          responsesMode={responsesMode}
          onResponsesModeChange={setResponsesMode}
          onSend={handleSeal}
          sealing={sealing}
        />
      </div>
    );
  }

  // Phase: Sealing (brief loader shown while public seal RPC is in-flight)
  if (phase === 'sealing') {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="text-center space-y-4">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-blue-50">
            <Sparkles className="h-6 w-6 text-blue-500 animate-pulse" />
          </div>
          <p className="text-muted-foreground"><Trans>Sealing your letter...</Trans></p>
        </div>
      </div>
    );
  }

  // Phase: Review + Send (private docs only)
  if (phase === 'review' && mode) {
    return (
      <LetterReviewScreen
        docId={docId ?? ''}
        stories={stories}
        mode={mode}
        emails={emails}
        receiverName={receiverName}
        predictions={predictions}
        sealing={sealing}
        onSeal={handleSeal}
        onBack={() => setPhase('predict')}
        responsesMode={responsesMode}
        onResponsesModeChange={setResponsesMode}
      />
    );
  }

  // Phase: Confirmation
  if (phase === 'confirmation' && mode) {
    return (
      <LetterSealConfirmation
        docId={docId ?? ''}
        receiverName={receiverName}
        mode={mode}
        storyCount={stories.length}
        {...sealed}
        isPublicDoc={doc.visibility === 'public'}
        openedFromDoc={routeState?.fromDoc === true}
      />
    );
  }

  return null;
}
