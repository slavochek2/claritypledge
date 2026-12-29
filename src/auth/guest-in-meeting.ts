/**
 * @file guest-in-meeting.ts
 * @description P1955: whether opening an emailed sign-in link here would take a guest out of a meeting (GuestInMeeting.tsx asks then).
 */
import { supabase } from '@/lib/supabase';
import { isHeldSession } from '@/app/data/guest-account';
import { isGuestSessionInUse } from '@/app/data/guest-session-in-use';

/** `email_change` adds an address to the guest's own account, which keeps the meeting (P1809 D13): it never asks. Unknown counts as no,
 *  also in a browser without locks, which cannot tell (guest-session-in-use.ts). */
export async function wouldEndGuestMeeting(otpType: string): Promise<boolean> {
  if (otpType === 'email_change') return false;
  try {
    const { data } = await supabase.auth.getSession();
    return isHeldSession(data?.session) && (await isGuestSessionInUse());
  } catch {
    return false;
  }
}
