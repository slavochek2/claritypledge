/**
 * @file canvas-new-card-copy.ts
 * @description P1621: the sentences the owner reads around adding a card by hand. Every one is shown to the owner, so each is marked until the founder approves it.
 */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { CANVAS_BOX_CARD_LIMIT } from '@/lib/canvas-boxes';

// [FOUNDER DECISION: pending P1621 review] wording of the full-box message.
export let FULL_BOX_TEXT = follow(() => t`This box is full. It holds ${CANVAS_BOX_CARD_LIMIT} cards.`, (words) => { FULL_BOX_TEXT = words; });
// [FOUNDER DECISION: pending P1621 review] wording of the same-words refusal.
export let DUPLICATE_POINT_TEXT = follow(() => t`This box already has that point.`, (words) => { DUPLICATE_POINT_TEXT = words; });
// [FOUNDER DECISION: pending P1621 review] the quiet label on a box that holds typed text nobody saved yet.
export let UNSAVED_TEXT_LABEL = follow(() => t`Unsaved text`, (words) => { UNSAVED_TEXT_LABEL = words; });
