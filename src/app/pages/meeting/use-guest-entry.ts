/**
 * @file use-guest-entry.ts
 * @description P1809: the door's one press. "Ask to join" needs a name and the terms tick; then, in order: the held
 * account (reused if one is already signed in), its profile (guest_enter), and then together the profile read into the app and the ask.
 * One press leads to the waiting screen; a double press and a retry never make a second account (enterAsGuest).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { useAuth } from '@/auth';
import { cleanGuestName, enterAsGuest } from '@/app/data/guest-account';
import { rememberGuestCode } from '@/app/data/guest-scope';
import { askToJoin, type MeetingPeek } from '@/app/data/meeting-service';

export type DoorError = 'name' | 'tick' | 'failed' | null;

export interface GuestEntry {
  name: string;
  setName: (name: string) => void;
  ticked: boolean;
  setTicked: (ticked: boolean) => void;
  busy: boolean;
  /** True from the press until it settles: the page reads no meeting state meanwhile. */
  busyRef: MutableRefObject<boolean>;
  /** True once the press itself read the meeting: the page's first look, which the sign-in change would start, is not needed. */
  handledRef: MutableRefObject<boolean>;
  error: DoorError;
  submit: () => Promise<void>;
}

export function useGuestEntry(opts: {
  code: string;
  apply: (p: MeetingPeek) => void;
  action: { current: number };
  /** The ask did not complete although the account exists: the page reads the meeting again. */
  onAccountReady: () => void;
}): GuestEntry {
  const { code, apply, action, onAccountReady } = opts;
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
  const [ticked, setTicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DoorError>(null);
  const busyRef = useRef(false);
  const handledRef = useRef(false);

  const submit = useCallback(async () => {
    if (busyRef.current) return; // a second press while the first runs
    if (!cleanGuestName(name)) return setError('name');
    if (!ticked) return setError('tick');
    busyRef.current = true;
    setBusy(true);
    setError(null);
    let accountReady = false;
    const gone = left.current;
    try {
      await enterAsGuest(name);
      if (gone.signal.aborted) return; // they left meanwhile: no knock for someone who is not there
      accountReady = true;
      rememberGuestCode(code);
      action.current += 1; // a read that started before this press never undoes it
      // The profile's reads wait for a visible tab; the knock does not wait for them, so the host sees it at once.
      const profile = latest.current.refreshProfile({ whileVisible: gone.signal });
      const [asked, read] = await Promise.allSettled([askToJoin(code), profile]);
      if (asked.status === 'rejected') throw asked.reason;
      if (read.status === 'rejected') throw read.reason;
      handledRef.current = !latest.current.user; // a sign-in already shown starts no look: the flag would swallow the next one
      apply(asked.value);
      setEntered(true);
    } catch {
      if (gone.signal.aborted) return;
      setError('failed');
      if (accountReady) onAccountReady();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [name, ticked, code, action, apply, onAccountReady]);

  // The account is there but its profile did not load: the door would stay up without a word. A second press goes on.
  const stalled = entered && !busy && !auth.user;
  return { name, setName, ticked, setTicked, busy, busyRef, handledRef, error: error ?? (stalled ? 'failed' : null), submit };
}
