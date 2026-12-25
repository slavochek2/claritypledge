import { signInWithEmail } from '@/app/data/api';
import { requestLetterResponseSignin } from '@/app/data/letters-service';
import { POSITION_VALUES, type PositionType } from '@/app/types';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';

interface Draft {
  ratings: Array<{ storyId: string; rating: number }>;
  positions: Array<{ pointId: string; position: string }>;
}

/**
 * P684: Letter-response path uses the edge function (admin generateLink → OTP, cross-browser).
 * Standard PKCE magic links fail when email opens in a different browser from the signup tab.
 */
export const isLetterReply = (params: URLSearchParams) => params.get('source') === 'letter-response';

/**
 * Stores the answers in this tab and emails the link that saves them. Only that email can (P1923), so the letter form's
 * Resend Link uses this too. Throws when the request fails.
 */
export async function sendLetterReplyLink(params: URLSearchParams, name: string, email: string): Promise<{ error: null }> {
  const letterId = params.get('letterId') ?? '';
  const draftJson = sessionStorage.getItem(`letter-response-draft-${letterId}`);
  const draft = draftJson ? (JSON.parse(draftJson) as Draft) : { ratings: [], positions: [] };
  await requestLetterResponseSignin({
    letterId,
    name: name.trim(),
    email: email.trim(),
    termsAccepted: true,
    termsVersion: CURRENT_TERMS_VERSION,
    ratings: draft.ratings,
    positions: draft.positions.map((p) => ({
      pointId: p.pointId,
      position: POSITION_VALUES[p.position as PositionType] ?? 0,
    })),
  });
  return { error: null };
}

/** Sends the sign-up form's email once more: the same kind as the first time. */
export function resendSignupLink(params: URLSearchParams, name: string, email: string, options: Parameters<typeof signInWithEmail>[2]) {
  return isLetterReply(params) ? sendLetterReplyLink(params, name, email) : signInWithEmail(email, 'signup', options);
}
