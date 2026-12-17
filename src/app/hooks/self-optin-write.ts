/**
 * @file self-optin-write.ts
 * @description Your own yes/no write to a Listening Game roster, shared by the event roster
 * (use-listening-roster) and the chat roster (use-chat-listening-roster, P1776).
 *
 * Your latest choice wins over a roster read that overlapped your write (review round 36); writes queue
 * on `tail` so the server applies them in the order you chose (round 38); only the latest write of the
 * roster still on screen may change it (round 37); saying no drops your card at once and a refused write
 * puts it back, both ways (rounds 34, 38); the answer is applied again on success so a reconnect read that
 * saw the old row mid-write does not win.
 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';

export type SelfWrite = { seq: number; inFlight: number; optedIn: boolean | null; tail: Promise<void> };

export function freshSelfWrite(): SelfWrite {
  return { seq: 0, inFlight: 0, optedIn: null, tail: Promise.resolve() };
}

export function withMember(prev: ReadonlySet<string>, id: string, member: boolean): Set<string> {
  const next = new Set(prev);
  if (member) next.add(id);
  else next.delete(id);
  return next;
}

/** Your own "no" (P1857 D40): set with your yes, so your word never reads "Undecided" while the write is on its way. */
type OwnNo = { wasOut: boolean; setOptedOutIds: Dispatch<SetStateAction<ReadonlySet<string>>> };

/** Runs one opt-in write; `send` does the server call(s) and receives `isCurrent` (this roster still on screen). */
export async function writeOwnChoice(o: {
  selfWrite: MutableRefObject<SelfWrite>;
  userId: string;
  optedIn: boolean;
  wasIn: boolean;
  setOptedInIds: Dispatch<SetStateAction<Set<string>>>;
  send: (isCurrent: () => boolean) => Promise<void>;
  no?: OwnNo;
}): Promise<boolean> {
  const { selfWrite, userId, optedIn, wasIn, setOptedInIds, no } = o;
  const write = selfWrite.current;
  const seq = ++write.seq;
  const latest = () => selfWrite.current === write && write.seq === seq;
  if (latest()) {
    write.optedIn = optedIn;
    if (!optedIn) {
      setOptedInIds((prev) => withMember(prev, userId, false));
      no?.setOptedOutIds((prev) => withMember(prev, userId, true));
    }
  }
  write.inFlight += 1;
  const prior = write.tail;
  let release = () => {};
  write.tail = new Promise<void>((resolve) => { release = resolve; });
  try {
    await prior;
    await o.send(() => selfWrite.current === write);
  } catch (err) {
    if (latest()) {
      write.optedIn = wasIn;
      setOptedInIds((prev) => withMember(prev, userId, wasIn));
      if (no) no.setOptedOutIds((prev) => withMember(prev, userId, no.wasOut));
    }
    throw err;
  } finally {
    write.inFlight -= 1;
    release();
  }
  if (latest()) {
    setOptedInIds((prev) => withMember(prev, userId, optedIn));
    no?.setOptedOutIds((prev) => withMember(prev, userId, !optedIn));
  }
  return true;
}
