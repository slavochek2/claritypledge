/**
 * P1809: the edge functions that accept a user token and are deliberately OPEN to a held account (a guest in a meeting). Every other
 * function that accepts a user token must call the guard in guest.ts (src/tests/p1809-edge-guest-guard.test.ts derives the list of
 * functions from the directory and fails on one that does neither). Each entry says why it is safe: what binds the caller to THAT meeting.
 * Pure data, so vitest loads it.
 */
export const GUEST_ALLOWED: Record<string, string> = {
  'call-pass':
    'The meeting call itself. chat_call_issue_pass (database) runs the one access rule for the named conversation (membership, blocks, the chat switch) and raises 42501 for a non-member.',
  'chat-media':
    'Photos of a chat. The database checks membership of the named conversation before anything is signed, and refuses photos in meetings and in the Mirror, the only two chats a guest has.',
  'chat-voice':
    'Voice notes in the meeting chat. chat_voice_check_post / chat_voice_reserve_upload (database) run the same membership rule as send_chat_message; a non-member never causes a read, a sign or a delete.',
  'transcribe-slice':
    'Live transcription of the call. getMembership(roomId, userId) must find the caller as a member of THAT room, and that member must have consented, before any Gemini call.',
  'gcs-signed-url':
    'The call recording upload of the same room capture. A room target needs the caller to be the named room member of THAT room code (getRoomMembership); a session target needs the caller to be its creator or joiner. Not a member: 403.',
  'mirror-reply':
    "The Mirror agent (D4). The user path answers only in the caller's own Mirror; a question about a meeting got there through mirror_ask, which checks membership of that chat. The database refuses a guest's messages and AI spend while they sit in no meeting.",
  'clarify-draft':
    "Clarify, the Mirror agent's drafting (D4). Works only on a draft the caller owns, and every function that starts a draft from a chat checks access to that chat (_chat_access_since). Publishing publicly, and AI spend while in no meeting, are refused by the database.",
  'translate-content':
    "The Translate button. The request names a row, never a text, and the row is read with the caller's own token under the same row security as the page: what a guest cannot read is answered 404. The daily limit of characters counts a guest in a meeting like a member, and one in no meeting like someone signed out.",
  'newsletter-subscription':
    'Treated as signed out: a held account counts as having no proven email (is_anonymous), so the function answers { member: false } and does no work.',
};
