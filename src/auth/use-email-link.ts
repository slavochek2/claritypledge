/**
 * @file use-email-link.ts
 * @module auth
 *
 * A sign-in button in an email: event emails (P1380, EventLinkPage) and the "call me back" email (P1946, CallLinkPage). Each
 * says which server function answers, and has its own look.
 *
 * WHY A PAGE AND A PRESS, NOT A ONE-CLICK LINK. Work mail systems (link scanners, previews)
 * open every link in an email by themselves. A link that signs you in on open would be spent,
 * or worse used, by the scanner. So the page first asks the function WHO the button is for
 * (`peek` — spends nothing) and shows it. Only the human press redeems the ticket (single use) and answers with
 * `/auth/verify?token_hash=…` (signs in, then the page the button was for).
 *
 * When the button cannot sign this account in (already used, expired, or an account that
 * never signs in from email) the page says so and offers a plain Sign in to the same page,
 * instead of silently landing on the login form (founder, 2026-10-02: "it brings me to the
 * welcome back page").
 *
 * The ticket is never shown, logged or stored here; it stays in the address bar only so
 * a network failure can be retried.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { safeAppPath } from './event-link-path';

/** Call emails: whose button it is and the page it opens, also when it cannot sign them in. */
export interface EmailLinkOwner {
  profileId?: string;
  page?: string;
}
/** What the function says when the button can sign its person in. */
export interface EmailLinkPerson extends EmailLinkOwner {
  mode: 'continue';
  name: string | null;
  avatarUrl: string | null;
  avatarColor: string | null;
  hasPledged?: boolean;
  /** Event emails: the event's title. */
  eventTitle?: string;
  /** Call emails: who asked. */
  askerName?: string | null;
  askerAvatarUrl?: string | null;
  askerAvatarColor?: string | null;
}
export type Peek = EmailLinkPerson | (EmailLinkOwner & { mode: 'login'; to: string; reason: string });

export interface EmailLinkSource {
  /** The server function that knows this kind of ticket. */
  fn: string;
  /** Where "Sign in" leads when the server does not know the ticket at all. */
  fallback: string;
}

export const ticketInAddress = (): string => new URLSearchParams(window.location.search).get('ticket') ?? '';

/** The normal login, ending on the page the button was for. */
export function loginFor(person: EmailLinkOwner): string {
  const page = safeAppPath(person.page);
  return page ? `/login?redirect=${encodeURIComponent(page)}` : '/login';
}

const signInInstead = (d: Record<string, unknown>): Peek => ({
  ...(d as EmailLinkOwner), mode: 'login', to: safeAppPath(d.to) ?? '/login', reason: String(d.reason ?? 'unknown'),
});

/** Peeks on open, redeems on the press. `go(then)`: `then` runs once the press was accepted, just before the sign-in takes over. */
export function useEmailLink({ fn, fallback }: EmailLinkSource, ticket: string) {
  const navigate = useNavigate();
  const [peek, setPeek] = useState<Peek | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  const ask = async (body: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const { data, error } = await supabase.functions.invoke(fn, { body: { t: ticket, ...body } });
    if (error && (error as { context?: { status?: number } }).context?.status === 400) {
      return { mode: 'login', to: fallback, reason: 'unknown' };
    }
    if (error) throw error;
    return (data ?? {}) as Record<string, unknown>;
  };

  useEffect(() => {
    if (!ticket || started.current) return;
    started.current = true;
    ask({ peek: true })
      .then((d) => {
        setPeek(d.mode === 'continue' ? (d as unknown as Peek) : signInInstead(d));
      })
      .catch((err) => {
        console.warn('[event-link] peek failed:', err);
        setFailed(true);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket]);

  const go = async (then?: () => void) => {
    setBusy(true);
    setFailed(false);
    try {
      const d = await ask({});
      // It stopped working since the page was opened (used on another device, expired, withdrawn): say so here too.
      if (d.mode === 'login') return setPeek(signInInstead(d));
      const to = safeAppPath(d.to);
      if (!to) throw new Error('no destination');
      then?.();
      navigate(to, { replace: true });
    } catch (err) {
      console.warn('[event-link] continue failed:', err);
      setFailed(true);
      setBusy(false);
    }
  };

  return { peek, busy, failed, go };
}
