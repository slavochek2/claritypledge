/**
 * @file use-guest-entry.ts
 * @description P1809: the door's one press. "Ask to join" needs a name; then, in order: the link is checked (a dead one
 * makes no account), the held
 * account (reused if one is already signed in), its profile (guest_enter), and then together the profile read into the app and the ask.
 * One press leads to the waiting screen; a double press and a retry never make a second account (enterAsGuest).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { useAuth } from '@/auth';
import { cleanGuestName, enterAsGuest } from '@/app/data/guest-account';
import { rememberGuestCode } from '@/app/data/guest-scope';
import { whileHoldingGuestSession } from '@/app/data/guest-session-in-use';
import { askToJoin, cancelAsk, type MeetingDoor, type MeetingPeek } from '@/app/data/meeting-service';

export type DoorError = 'name' | 'failed' | null;

export interface GuestEntry {
  name: string;
  setName: (name: string) => void;
  busy: boolean;
  /** True from the press until it settles: the page reads no meeting state meanwhile. */
  busyRef: MutableRefObject<boolean>;
  /** True once the press itself read the meeting: the page's first look, which the sign-in change would start, is not needed. */
  handledRef: MutableRefObject<boolean>;
  error: DoorError;
  submit: () => Promise<void>;
  /** The person went back while the press runs: nobody is asked any more, unless the ask is already out. */
  withdraw: () => void;
}

export function useGuestEntry(opts: {
  code: string;
  apply: (p: MeetingPeek) => void;
  action: { current: number };
  /** What the server says about the link. Rejects when it cannot be read: the press then says so and can be repeated. */
  readLink: () => Promise<MeetingDoor>;
  /** P1857 D84: what stands between the press and the ask (the question about the microphone); false: this press ends here. */
  before: () => Promise<boolean>;
  /** The ask did not complete although the account exists: the page reads the meeting again. */
  onAccountReady: () => void;
}): GuestEntry {
  const { code, apply, action, readLink, before, onAccountReady } = opts;
  // The press outlives the render it was made in: the sign-in it causes gives a new refreshProfile, and the old one, made with
  // nobody signed in, does nothing.
  const auth = useAuth();
  const latest = useRef(auth);
  useLayoutEffect(() => {
    latest.current = auth;
  });
  const left = useRef(new AbortController()); // aborted once the page is gone: its press reads nothing more
  useEffect(() => {
    const page = new AbortController();
    left.current = page;
    return () => page.abort();
  }, []);
  const [entered, setEntered] = useState(false);
  const [name, setName] = useState('');
  const nameRef = useRef(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DoorError>(null);
  const busyRef = useRef(false);
  const turn = useRef(0); // which press; withdrawing ends it
  const handledRef = useRef(false);

  const type = useCallback((next: string) => {
    nameRef.current = next;
    setName(next);
    setError((e) => (e === 'name' ? null : e)); // answered by typing one
  }, []);

  const submit = useCallback(async () => {
    if (busyRef.current) return; // a second press while the first runs
    if (!cleanGuestName(name)) return setError('name');
    if (!(await before()) || left.current.signal.aborted || busyRef.current) return;
    const given = nameRef.current; // typed on while the question was open
    if (!cleanGuestName(given)) return setError('name');
    busyRef.current = true;
    setBusy(true);
    setError(null);
    let made = false; // the account exists: the meeting can be read, however the press ends
    const gone = left.current;
    const mine = (turn.current += 1);
    const withdrawn = () => !gone.signal.aborted && mine !== turn.current;
    const over = () => gone.signal.aborted || withdrawn();
    const enter = async () => {
      if (over()) return; // they left while this waited for another tab
      // No account for a dead link: the page shows that it is dead. Already a guest: the ask itself answers.
      if (!latest.current.session && (await readLink()).state === 'gone') return;
      if (over()) return;
      await enterAsGuest(given);
      made = true;
      if (over()) return; // they left meanwhile: no knock for someone who is not there
      rememberGuestCode(code);
      action.current += 1; // a read that started before this press never undoes it
      // The profile's reads wait for a visible tab; the knock does not wait for them, so the host sees it at once.
      const profile = latest.current.refreshProfile({ whileVisible: gone.signal });
      const [asked, read] = await Promise.allSettled([askToJoin(code), profile]);
      if (asked.status === 'rejected') throw asked.reason;
      if (withdrawn()) return cancelAsk(code); // they went back while it was on its way: the host stops seeing them
      if (read.status === 'rejected') throw read.reason;
      handledRef.current = !latest.current.user; // a sign-in already shown starts no look: the flag would swallow the next one
      apply(asked.value);
      setEntered(true);
    };
    try {
      await whileHoldingGuestSession(enter); // from before the account exists: the home page in another tab never ends it under the press
      // Withdrawn after the account was made: they are a guest now, and the page shows what the meeting says about them.
      if (made && withdrawn()) onAccountReady();
    } catch {
      if (gone.signal.aborted) return;
      if (!withdrawn()) setError('failed'); // a press they took back has nothing to say the next time
      if (made) onAccountReady();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [name, code, action, apply, readLink, before, onAccountReady]);

  const withdraw = useCallback(() => {
    turn.current += 1;
  }, []);

  // The account is there but its profile did not load: the door would stay up without a word. A second press goes on.
  const stalled = entered && !busy && !auth.user;
  return { name, setName: type, busy, busyRef, handledRef, error: error ?? (stalled ? 'failed' : null), submit, withdraw };
}
