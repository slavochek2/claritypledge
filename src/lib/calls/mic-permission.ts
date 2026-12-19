/**
 * @file mic-permission.ts
 * @description P1857 D84: what the browser says about the microphone, read without asking the person. Used by the
 * meeting-link page, which asks before the browser does, and by a join that may go without a microphone.
 */
export type MicPermission = 'granted' | 'denied' | 'ask';

async function queried(): Promise<PermissionStatus | null> {
  try {
    return (await navigator.permissions?.query({ name: 'microphone' as PermissionName })) ?? null;
  } catch {
    return null; // this browser does not answer about the microphone
  }
}

/** A browser that cannot answer names its microphones only once it was allowed to open one; otherwise it counts as not asked. */
async function namesMicrophones(): Promise<boolean> {
  try {
    return (await navigator.mediaDevices?.enumerateDevices())?.some((d) => d.kind === 'audioinput' && d.label !== '') ?? false;
  } catch {
    return false;
  }
}

const answerOf = (status: PermissionStatus): MicPermission => (status.state === 'prompt' ? 'ask' : status.state);

export async function micPermission(): Promise<MicPermission> {
  const status = await queried();
  if (status) return answerOf(status);
  return (await namesMicrophones()) ? 'granted' : 'ask';
}

/** Follows the browser's setting while the page is open; returns what stops it. */
export function watchMicPermission(onChange: (now: MicPermission) => void): () => void {
  let status: PermissionStatus | null = null;
  let stopped = false;
  const tell = () => { if (status && !stopped) onChange(answerOf(status)); };
  void queried().then((s) => {
    if (stopped || !s) return;
    status = s;
    s.addEventListener?.('change', tell);
  });
  return () => {
    stopped = true;
    status?.removeEventListener?.('change', tell);
  };
}
