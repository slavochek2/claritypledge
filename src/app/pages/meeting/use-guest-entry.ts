/**
 * @file use-guest-entry.ts
 * @description P1809: the door's one press. "Ask to join" needs a name and the terms tick; then, in order: the held
 * account (reused if one is already signed in), its profile (guest_enter), the profile read into the app, and the ask.
 * One press leads to the waiting screen; a double press and a retry never make a second account (enterAsGuest).
 */
import { useCallback, useRef, useState, type MutableRefObject } from 'react';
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
  const { refreshProfile } = useAuth();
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
    try {
      await enterAsGuest(name);
      await refreshProfile();
      accountReady = true;
      rememberGuestCode(code);
      action.current += 1; // a read that started before this press never undoes it
      const answer = await askToJoin(code);
      handledRef.current = true;
      apply(answer);
    } catch {
      setError('failed');
      if (accountReady) onAccountReady();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [name, ticked, refreshProfile, code, action, apply, onAccountReady]);

  return { name, setName, ticked, setTicked, busy, busyRef, handledRef, error, submit };
}
