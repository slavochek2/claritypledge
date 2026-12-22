/**
 * @file use-not-now.ts
 * @description P1857 D81: the other person answered your request with Not now. The call says so once, at the top, for a few
 * seconds. Read from the rounds themselves, so an answer that came while the page was hidden, the connection was lost or the
 * call was minimised is still said when the person is back.
 */
import { useEffect, useRef, useState } from 'react';
import { getListeningDeclineReason, type ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { usePageVisible } from '@/app/pages/chat/chat-hooks';
import { sayInCall } from './call-notices';

/** Your requests this page has seen waiting, each until its answer was said to the end or another answer came. Outside the component: a minimised call takes its
 *  screen away. */
const waiting = new Set<string>();

/** Another call began: what waited in the one before is not said in this one. */
export const forgetWaitingRequests = () => waiting.clear();

/** A request that was waiting here and is now answered Not now, still to be said. Any other end is said elsewhere. */
function answeredNotNow(rounds: readonly ListeningRound[], userId: string): ListeningRound | null {
  let answered: ListeningRound | null = null;
  for (const r of rounds) {
    if (r.speakerId !== userId) continue;
    if (r.status === 'pending') waiting.add(r.id);
    else if (r.status !== 'declined') waiting.delete(r.id);
    else if (waiting.has(r.id)) answered = r;
  }
  return answered;
}

/** "{name}: not now", in the call's notices (D113). */
export function useNotNowNotice(rounds: readonly ListeningRound[], userId: string, authorNames: Record<string, string>): void {
  const [said, setSaid] = useState<{ id: string; partnerId: string; reason: string } | null>(null);
  const tabShown = usePageVisible();
  const reading = useRef<string | null>(null);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  useEffect(() => {
    const round = answeredNotNow(rounds, userId);
    // A hidden tab reads nothing (metered-services rule 3); the answer is read and said once the tab is shown.
    if (!round || !tabShown || reading.current === round.id) return;
    const { id, partnerId } = round;
    if (reading.current) waiting.delete(reading.current);
    reading.current = id;
    // A page from before this version may send its own words; without them the answer is the button's.
    void getListeningDeclineReason(id).catch(() => null).then((reason) => {
      if (!here.current || reading.current !== id) return; // minimised meanwhile: said when the call is back
      setSaid({ id, partnerId, reason: reason ?? LISTENING_GAME_UI.notNowReason });
    });
  }, [rounds, userId, tabShown]);
  const line = said ? LISTENING_GAME_UI.declinedNotice(authorNames[said.partnerId] ?? LISTENING_GAME_UI.someone, said.reason) : null;
  const saidId = said?.id;
  useEffect(() => {
    if (!saidId || !line || !waiting.has(saidId)) return;
    sayInCall({ id: `not-now:${saidId}`, kind: 'not-now', text: line, onGone: () => { waiting.delete(saidId); } });
  }, [saidId, line]);
}
