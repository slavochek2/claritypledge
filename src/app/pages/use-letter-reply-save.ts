/**
 * @file use-letter-reply-save.ts
 * @description P935 / P1842: saves the letter answers a reader gave before signing in, when they
 * come back to the sign-up page signed in (Google, or an already open session).
 */
import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { submitLetterResponseAuthenticated } from "@/app/data/letters-service";
import { CURRENT_TERMS_VERSION } from "@/lib/constants";
import { pathSegment } from "@/lib/profile-path";

interface LetterDraft {
  ratings: Array<{ storyId: string; rating: number }>;
  positions: Array<{ pointId: string; position: string }>;
}

/** The answers the reading page left in this tab. An unusable draft is dropped: it can never be saved. */
function readDraft(draftKey: string): LetterDraft | null {
  const draftJson = sessionStorage.getItem(draftKey);
  if (!draftJson) return null;
  try {
    const draft = JSON.parse(draftJson) as Partial<LetterDraft> | null;
    if (Array.isArray(draft?.ratings) && Array.isArray(draft?.positions)) return draft as LetterDraft;
  } catch {
    // not JSON: dropped below
  }
  sessionStorage.removeItem(draftKey);
  return null;
}

/**
 * `save` takes the sign-up address's params and returns false when they are not a letter reply.
 * Otherwise it stores the draft and forwards to the confirm page. On failure it stays put with
 * `failed` set and the draft kept: the confirm page cannot re-submit the draft, it sends the
 * reader back to sign-up, so forwarding on failure looped forever (P1842).
 * `attempt` changes on `retry`, so the calling effect runs again.
 */
export function useLetterReplySave() {
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // One save at a time: the calling effect also re-runs when the profile refreshes, and under StrictMode.
  const savingRef = useRef(false);

  const save = useCallback((params: URLSearchParams): boolean => {
    if (params.get('source') !== 'letter-response') return false;
    const letterId = params.get('letterId') ?? '';
    // P1692: the id is data read off the address, so it becomes exactly one segment of the confirm address.
    const confirmPath = letterId ? `/letter/${pathSegment(letterId)}/confirm` : '/';
    const draftKey = `letter-response-draft-${letterId}`;
    const draft = letterId ? readDraft(draftKey) : null;
    if (!draft) {
      // Nothing buffered (already submitted, or stale link) — just forward.
      navigate(confirmPath, { replace: true });
      return true;
    }
    if (savingRef.current) return true;
    savingRef.current = true;

    // Draft stores the string PositionType (not numeric) — pass it through as-is,
    // exactly like letter-reading-page's authenticated onComplete path.
    submitLetterResponseAuthenticated(
      letterId,
      draft.ratings,
      draft.positions.map((p) => ({ pointId: p.pointId, position: p.position })),
      CURRENT_TERMS_VERSION,
    )
      .then(() => {
        sessionStorage.removeItem(draftKey);
        navigate(confirmPath, { replace: true });
      })
      .catch((err: unknown) => {
        console.error('[signup-page] submitLetterResponseAuthenticated error:', err);
        setFailed(true);
      })
      .finally(() => {
        savingRef.current = false;
      });
    return true;
  }, [navigate]);

  const retry = () => {
    setFailed(false);
    setAttempt((n) => n + 1);
  };

  return { save, failed, retry, attempt };
}
