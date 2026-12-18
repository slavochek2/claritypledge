/**
 * @file org-auto-join.ts
 * @description What the sign-up callback does just before auto-joining a group: P1549 moves this browser's learning
 * parts to the account (a failure never blocks the join), and P1076 reads who invited the person.
 *
 * P1885: the prep-parts code loads on demand, not with the app's opening. Imported statically it put ~5 KB of
 * event-preparation code into the bundle every opening downloads (P1587 budget), for a step that runs only when
 * someone signs up through a group invite. The load sits under a deadline and inside a catch, so a chunk that fails
 * or never arrives keeps the parts local and the join goes on, the same promise the move itself already keeps.
 */
import { isValidUUID } from '@/lib/auth-gate-utils';
import { withDeadline } from '@/lib/with-deadline';

const LOAD_DEADLINE_MS = 5000;

async function moveLocalPrepParts(profileId: string): Promise<void> {
  try {
    const loading = import('@/app/prototypes/events/prep/prep-local-parts');
    // After the deadline nothing awaits `loading`; a rejection that arrives later must not surface unhandled.
    loading.catch(() => {});
    const { moveLocalPrepPartsToAccount } = await withDeadline(
      loading,
      LOAD_DEADLINE_MS,
      'loading prep parts',
    );
    await moveLocalPrepPartsToAccount(profileId);
  } catch (err) {
    console.error('Could not load the prep-parts move; parts stay on this browser', err);
  }
}

export async function prepareOrgAutoJoin(profileId: string, joinQuery: string | undefined): Promise<string | undefined> {
  await moveLocalPrepParts(profileId);
  const rawFrom = new URLSearchParams(joinQuery ?? '').get('from');
  return rawFrom && isValidUUID(rawFrom) ? rawFrom : undefined;
}
