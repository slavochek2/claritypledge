/**
 * @file ConsentLabel.tsx
 * @description P1592: the consent section of /transcribe/:code — the intro paragraph. Tapping Join is the consent (no toggle). For an event room the wording says the words are posted to the event's channel
 * for its attendees; otherwise it is today's text. The room is looked up first
 * (useRoomEventState): while that runs the intro shows no committed wording, and when it fails the EVENT wording is shown (the broader audience; see the hook). Kept out of
 * the page so its function does not grow.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import type { Ref } from 'react';
import { ROOM_CHECK_FAILED, ROOM_NOT_FOUND, ROUND_UPDATE_CONSENT } from '@/app/components/session/capture-copy';
import type { RoomEventState } from './use-room-event';
import { DISCLOSURE_ID } from './use-room-disclosure';

export function ConsentSection({ state, mastermind, introRef }: { state: RoomEventState; mastermind: boolean | null; introRef?: Ref<HTMLParagraphElement> }) {
  useLanguage();
  // The live region only ever receives settled text: until an event room's mastermind answer is in, it still says 'Checking this room…'.
  const checking = state === 'loading' || (state === 'event' && mastermind === null);
  return (
    <>
      <p id={DISCLOSURE_ID} ref={introRef} tabIndex={-1} role="status" aria-live="polite" className="text-sm text-muted-foreground mb-6 outline-none" data-testid="transcribe-consent-intro">
        {/* [FOUNDER DECISION: copy] — P1236 removed a "corrected transcript afterwards" promise
            from this screen because nothing kept it. Restore one only once the saved transcript
            is live and verified. The event-room wording below is founder-approved (P1592). */}
        {state === 'failed' ? (
          ROOM_CHECK_FAILED
        ) : state === 'unknown' ? (
          ROOM_NOT_FOUND
        ) : checking ? (
          t`Checking this room…`
        ) : (
          <>
            {state === 'chat' ? (
              <Trans>Your spoken words will be transcribed live and shown in this room, and posted to the chat this room belongs to as a thread about 2 minutes after the session ends, where everyone in that chat can read it, including people who are not here, attributed to you with a timestamp. The room&rsquo;s audio is recorded.</Trans>
            ) : state === 'event' ? (
              <Trans>Your spoken words will be transcribed live and shown in this room, and a clean version is posted to this event&apos;s channel after each round; anything said outside a round is posted after the room ends, attributed to you with a timestamp. The room&rsquo;s audio is recorded.</Trans>
            ) : (
              <Trans>Your spoken words will be transcribed live and shown to everyone in this room, attributed to you with a timestamp. The room&rsquo;s audio is recorded.</Trans>
            )}
            {mastermind ? ` ${ROUND_UPDATE_CONSENT}` : ''}
          </>
        )}
      </p>
    </>
  );
}
