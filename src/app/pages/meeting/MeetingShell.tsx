/**
 * @file MeetingShell.tsx
 * @description The frame of every step of the meeting-link page. P1955 (founder, 2026-12-29): the steps are one screen that stays put. On all of
 * them, from the first choice to the wait, the title and the person's own tile stand at the same place and size (JoinScreen); only
 * what is under them changes.
 */
import { LanguageSelect } from '@/i18n/language-select';
import type { ReactNode } from 'react';
import { useAuth } from '@/auth';
import { isHeldSession } from '@/app/data/guest-account';
import { useRoomCall } from '@/app/contexts/call-context';
import { RoomCaptureBarClaimSilent } from '@/app/components/session/room-capture-bar-slot';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { DARK_BACK_SCOPE } from './meeting-dark';
import { MeetingStage } from './MeetingStage';

/** Hung from the top: centred, every step of another height would move the title. 600 px is about the tallest step; a third of what a
 *  taller screen has left stands above it. On a short phone the tile gives way, so the last choice stays in view. */
const STEADY = 'pt-[clamp(0px,calc((100dvh-600px)/3),8rem)] [@media(max-height:640px)]:[--guest-tile-max-h:18dvh]';

/** P1857 D49: every step stands on the call's dark stage. The page has no site header or footer (founder, 2026-12-15, like Meet). Back is for a registered person only: a guest has nowhere
 *  to go back to. It is an arrow in the window's own corner and takes no room from the step: in a row of its own it pushed the title down
 *  by 60 px, on the signed-in steps only (P1955). */
export function Shell({ children, testId, steady = false }: { children: ReactNode; testId: string; steady?: boolean }) {
  const { user, session } = useAuth();
  const covered = useRoomCall()?.screenOpen === true; // the call screen over the page says itself that a recording runs
  return (
    <MeetingStage>
      <div className="mx-auto w-full max-w-sm px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
        {covered && <RoomCaptureBarClaimSilent />}
        {user && !isHeldSession(session) ? <div className={cn(DARK_BACK_SCOPE, 'absolute left-4 top-[max(0.5rem,env(safe-area-inset-top))]')}><FocusHeader compact fallback="/chats" /></div> : null}
        {/* The same for everybody on every step, so it moves no title. Nothing while the languages are not live. */}
        <LanguageSelect place="join" look="dark" className="justify-end" />
        <section className={cn('flex flex-col items-center gap-5 text-center', steady ? STEADY : 'min-h-[80dvh] justify-center')} data-testid={testId}>
          {children}
        </section>
      </div>
    </MeetingStage>
  );
}

/** A step with the person's own tile. `title` is null until the server says whose meeting it is. */
export function JoinScreen({ testId, title, tile, children }: { testId: string; title: string | null; tile: ReactNode; children: ReactNode }) {
  return (
    <Shell testId={testId} steady>
      {/* Clear of the corner's arrow on a phone, on every step alike, so the lines never break differently. */}
      {title ? <h1 className="max-w-full break-words px-8 text-xl font-semibold [text-wrap:balance] sm:px-0">{title}</h1> : <Skeleton className="h-7 w-56 bg-neutral-700" />}
      {tile}
      {children}
    </Shell>
  );
}

/** The meeting is being read: the shape of the screen that follows. */
export function JoinSkeleton() {
  return (
    <Shell testId="meeting-link-loading" steady>
      <Skeleton className="h-7 w-56 bg-neutral-700" />
      <Skeleton className="aspect-video max-h-[var(--guest-tile-max-h,none)] w-full rounded-2xl bg-neutral-800" />
      <Skeleton className="h-12 w-52 rounded-full bg-neutral-800" />
      <Skeleton className="h-11 w-full bg-neutral-800" />
    </Shell>
  );
}
