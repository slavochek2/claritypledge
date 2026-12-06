/**
 * @file use-call-share.ts
 * @description P1780: the screen share's state inside one call, and its start/stop. Used only by use-call.ts, which owns
 * the session; the engine steps load with the engine (call-share.ts, through call-runtime.ts).
 */
import { useCallback, useState, type MutableRefObject } from 'react';
import { canShareScreen, type CallRoom, type CallShare, type CallStatus, type Session } from './call-config';
import { runtime } from './call-loader';

export function useCallShare(session: MutableRefObject<Session>, gen: MutableRefObject<number>, statusRef: MutableRefObject<CallStatus>) {
  const [share, setShareState] = useState<CallShare | null>(null);
  const [sharing, setSharing] = useState(false);
  const [sharePending, setSharePending] = useState(false);
  const [shareRefused, setShareRefused] = useState(false);
  const [shareAllowed, setShareAllowed] = useState(false);

  const setShare = useCallback((next: CallShare | null, mine: boolean) => {
    setShareState(next);
    setSharing(mine);
  }, []);

  const resetShare = useCallback(() => {
    setShareState(null);
    setSharing(false);
    setSharePending(false);
    setShareRefused(false);
    setShareAllowed(false);
  }, []);

  /** Start (the browser's own chooser) or stop this page's screen share. A cancelled chooser changes nothing. */
  const toggleShare = useCallback(async () => {
    const s = session.current;
    const room = s.room;
    if (!room || s.shareBusy || s.ending) return;
    const { shareOf, startShare, stopShare } = runtime();
    const myGen = gen.current;
    const live = () => gen.current === myGen && session.current === s && !s.ending;
    s.shareBusy = true;
    setSharePending(true);
    try {
      if (shareOf(room, s).sharing) {
        await stopShare(s, room);
      } else {
        if (statusRef.current !== 'in-call' || !s.shareAllowed) return;
        setShareRefused(false);
        const outcome = await startShare(s, room, live);
        if (live() && outcome === 'refused') setShareRefused(true);
        // D2: a newer share that started while the chooser was open wins; the room event skipped it while busy.
        if (outcome === 'started' && shareOf(room, s).stopLocal) await stopShare(s, room);
      }
    } finally {
      s.shareBusy = false;
      if (live()) {
        setSharePending(false);
        const seen = shareOf(room, s);
        setShare(seen.share, seen.sharing);
      }
    }
  }, [gen, session, setShare, statusRef]);

  /** After the join connected: the share already running in the call, and whether this pass may share. */
  const onJoined = useCallback((room: CallRoom, s: Session) => {
    const seen = runtime().shareOf(room, s);
    setShare(seen.share, seen.sharing);
    setShareAllowed(s.shareAllowed);
  }, [setShare]);

  /** What useCall hands to the screen (UseCall's share fields). */
  const view = { share, sharing, sharePending, shareRefused, canShare: shareAllowed && canShareScreen(), toggleShare };
  return { view, setShare, resetShare, onJoined };
}
