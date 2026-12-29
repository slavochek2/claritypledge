/**
 * @file CallBackStage.tsx
 * @description P1946: how the page behind the "call me back" email looks, before the sign-in (CallLinkPage) and after it
 * (CallBackPage): the person who asks, one sentence, and below it what can be done, on the call's own dark ground.
 */
import type { ReactNode } from 'react';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { MeetingStage } from '@/app/pages/meeting/MeetingStage';
import { DARK_MUTED } from '@/app/pages/meeting/meeting-dark';

export interface CallBackAsker {
  name: string;
  avatarUrl: string | null;
  avatarColor: string | null;
}

interface Props {
  /** Null where the page is not about a person (a button that no longer works). */
  person: CallBackAsker | null;
  heading: string;
  detail?: string;
  detailTestId?: string;
  testId: string;
  children: ReactNode;
}

export function CallBackStage({ person, heading, detail, detailTestId, testId, children }: Props) {
  return (
    <MeetingStage>
      <section
        className="mx-auto flex min-h-dvh w-full max-w-sm flex-col items-center justify-center gap-6 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))] text-center"
        data-testid={testId}
      >
        {person && <PersonAvatar person={{ name: person.name, avatarUrl: person.avatarUrl, avatarColor: person.avatarColor ?? undefined, hasPledged: false }} size="lg" className="!h-28 !w-28 !text-4xl" />}
        <div className="flex w-full flex-col gap-2">
          <h1 className="text-xl font-semibold [overflow-wrap:anywhere]">{heading}</h1>
          {detail && <p className={`text-base [overflow-wrap:anywhere] ${DARK_MUTED}`} data-testid={detailTestId}>{detail}</p>}
        </div>
        {children}
      </section>
    </MeetingStage>
  );
}
