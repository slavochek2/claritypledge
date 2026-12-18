/**
 * P1544: the server-side terms gate for the functions that send chat text to a model.
 *
 * The blocking terms popup is a client control. A cached old client, or a direct API call, never
 * sees it. mirror-reply and mirror-portrait therefore read the caller's recorded acceptance here
 * and refuse, before any job is reserved and before any model call, unless it is the current
 * version, or a notice-only successor of a version that already carried the mirror consent
 * (MIRROR_CONSENT_VERSIONS in terms-version.ts, the one place the server names them).
 *
 * The read uses the service client on the id taken from the verified JWT: a caller cannot name
 * another profile, and the column grants on profiles (P877) do not apply to the service role.
 * It fails closed: a missing row, a read error or any other value refuses.
 */

import { hasMirrorConsentVersion, SUPPORT_TERMS_VERSIONS } from './terms-version.ts';

/** A service-role supabase-js client; only `from('profiles').select().eq().maybeSingle()` is used. */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ProfileReader = { from(table: string): any };

async function acceptedVersion(service: ProfileReader, userId: string): Promise<unknown> {
  const { data, error } = (await service.from('profiles').select('accepted_terms_version').eq('id', userId).maybeSingle()) as {
    data: { accepted_terms_version?: unknown } | null;
    error: unknown;
  };
  return error || !data ? null : data.accepted_terms_version;
}

export async function callerHasCurrentTerms(service: ProfileReader, userId: string): Promise<boolean> {
  return hasMirrorConsentVersion(await acceptedVersion(service, userId));
}

/** P1555: the same read against Support's own list. Fails closed the same way. */
export async function callerHasSupportTerms(service: ProfileReader, userId: string): Promise<boolean> {
  const v = await acceptedVersion(service, userId);
  return typeof v === 'string' && SUPPORT_TERMS_VERSIONS.includes(v);
}

/** The typed refusal the client turns into "Accept the updated terms". Nothing else is in the body. */
export const TERMS_NOT_ACCEPTED_BODY = { error: 'terms_not_accepted', code: 'TERMS_NOT_ACCEPTED' } as const;
export const TERMS_NOT_ACCEPTED_STATUS = 409;
