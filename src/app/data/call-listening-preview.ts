/**
 * @file call-listening-preview.ts
 * @description The chat list's one line for a listening round. On its own because it reads the round's wording: every opening
 * of the app loads call-listening-types.ts, and from there it pulled that whole file into the first download (P1587 budget).
 */
import { t } from '@lingui/core/macro';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { parseListeningRoundLine } from './call-listening-types';

export function listeningRoundPreviewText(
  body: string | null | undefined,
  starterName?: string | null,
  partnerName?: string | null,
): string {
  const parsed = parseListeningRoundLine(body);
  if (!parsed) return LISTENING_GAME_UI.roundThreadTitle;
  const s = starterName?.trim() || t`Someone`;
  if (partnerName?.trim()) return LISTENING_GAME_UI.mainChatLine(s, partnerName.trim());
  return t`${s} started a listening round`;
}
