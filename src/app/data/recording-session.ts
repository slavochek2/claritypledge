/**
 * @file recording-session.ts
 * @description The record one person's recording hangs on. P1809: a guest (held account) may not write that table, so the server
 * makes the row for them. Whether this is a guest is read from the stored sign-in, without a request: room entry runs on deadlines.
 */
import { supabase } from '@/lib/supabase';
import { storedAuthEntry } from '@/auth/stored-session';
import { createClaritySession } from './api';

function storedSessionIsGuest(): boolean {
  try {
    const session = JSON.parse(storedAuthEntry() ?? 'null') as { user?: { is_anonymous?: boolean } } | null;
    return session?.user?.is_anonymous === true;
  } catch {
    return false;
  }
}

export async function mintRecordingSession(displayName: string, profileId: string): Promise<{ id: string }> {
  if (!storedSessionIsGuest()) return createClaritySession(displayName, profileId, false);
  const { data: id, error } = await supabase.rpc('guest_recording_session', { p_name: displayName });
  if (error) throw new Error(error.message);
  return { id: id as string };
}
