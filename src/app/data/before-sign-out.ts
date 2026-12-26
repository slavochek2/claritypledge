/**
 * @file before-sign-out.ts
 * @description P1711 review round 5h (Opus F3): work that must reach the server while the login session still exists.
 * A sign-out deletes the session on the server first, and only then tells the app; the calls server refuses a request
 * from a session that has gone (CC009). So whatever ends this person's calls registers here, and `signOut` runs it,
 * bounded, before the network sign-out. Another tab's sign-out is not covered: there the server's own deadlines end
 * the call (the ring deadline, D23).
 */

/** A step may return its request's promise, to be waited for; anything else is not waited on. */
type Step = () => unknown;

const steps = new Set<Step>();

/** Registers a step; the returned function removes it. */
export function onBeforeSignOut(step: Step): () => void {
  steps.add(step);
  return () => {
    steps.delete(step);
  };
}

let underWay = 0;
let started = 0;
let unsettled = 0;

/** Review round 5n (Opus 2): how long a sign-out counts as under way at most. The network sign-out has no timeout of its
 *  own (it waits on the auth lock, then on a request with no deadline), so a hung one must not leave Call and Accept
 *  doing nothing until a reload: after this the login is treated as still in use, which it is. */
export const SIGN_OUT_MARK_MS = 10_000;

/** A sign-out from this tab is under way (review round 5m coverage, Gemini 5): a call started or accepted now would reach
 *  the server after the steps above ended this person's calls, in a login about to be deleted, so nothing would end it. */
export function signOutUnderWay(): boolean {
  return underWay > 0;
}

/** P1930: a sign-out has begun and has not ended, however long it takes (no 10 s limit). For what must not come back for a
 *  person who may be leaving: showing their messages on the phone. */
export function signOutUnsettled(): boolean {
  return unsettled > 0;
}

/** How many sign-outs this tab has begun (review round 5n, Codex 3, Gemini 2): a request waiting to retry compares it
 *  with the count when it began, so a sign-out that began and settled while it waited still stops it. */
export function signOutsStarted(): number {
  return started;
}

/** Runs a sign-out, marked under way until it settles, whether it succeeds or fails (a failed one leaves calls usable),
 *  and at most `markMs`. */
export async function whileSigningOut<T>(run: () => Promise<T>, markMs = SIGN_OUT_MARK_MS): Promise<T> {
  started++;
  underWay++;
  unsettled++;
  let marked = true;
  const unmark = () => {
    if (!marked) return;
    marked = false;
    underWay--;
  };
  const timer = setTimeout(unmark, markMs);
  try {
    return await run();
  } finally {
    clearTimeout(timer);
    unmark();
    unsettled--;
  }
}

/** Runs every step and waits for them, at most `boundMs`: a request that hangs must not hold the sign-out. */
export async function runBeforeSignOut(boundMs: number): Promise<void> {
  const all = Promise.allSettled([...steps].map(async (step) => step()));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, boundMs);
  });
  await Promise.race([all, bound]);
  clearTimeout(timer);
}

/** P1799 §6: a question asked before a sign-out from this tab; resolves false to keep the person signed in. */
type Question = () => Promise<boolean>;
const questions = new Set<Question>();

/** Registers a question; the returned function removes it. */
export function askBeforeSignOut(question: Question): () => void {
  questions.add(question);
  return () => {
    questions.delete(question);
  };
}

/** Asks every registered question in turn; true when none was answered no (or none is registered). A question that
 *  throws counts as no: the person stays signed in, which loses nothing. */
export async function signOutAgreed(): Promise<boolean> {
  for (const question of [...questions]) {
    const yes = await question().catch(() => false);
    if (!yes) return false;
  }
  return true;
}
