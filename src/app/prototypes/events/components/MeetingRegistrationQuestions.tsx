/**
 * @file MeetingRegistrationQuestions.tsx
 * @description P1819: the step between tapping "Reserve a seat" and having a seat on an event whose host switched on the
 * meeting questions. LinkedIn (only when the person's profile has none, or when signed out and the profile is unknown), how
 * often they host meetings, and up to three high-stakes meetings they lead. Same shell as HikeRegistrationQuestions: a try
 * with answers missing marks each question itself and focuses the first; there is no disabled submit. A refusal from the
 * server marks the question it names (`serverInvalid`).
 */
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  HOSTING_FREQUENCIES, MAX_MEETING_KINDS, MEETING_KIND_GROUPS, meetingMissingKeys, normalizeLinkedinUrl,
  type HostingFrequency, type MeetingAnswers, type MeetingQuestionKey,
} from '@/app/data/meeting-question-model';
import { CONTINUE_LABEL, NAME_SHOWN_LINE, SIGN_IN_LINE } from './registration-copy';

/** The page button's own words, as on a hike's form. */
const FORM_TITLE = 'Reserve a seat';

/** [FOUNDER DECISION: all wording below, proposed at /dev.] */
export const MEETING_COPY = {
  lead: 'Three short questions so the session fits the people in it.',
  linkedinLabel: 'Your LinkedIn profile',
  linkedinHelp: 'Saved to your profile. Only the host sees it with your answers.',
  linkedinPlaceholder: 'linkedin.com/in/your-name',
  frequencyQuestion: 'How often do you host meetings?',
  kindsQuestion: 'Which high-stakes meetings do you lead?',
  kindsHelp: `Choose up to ${MAX_MEETING_KINDS}.`,
  kindsFull: `You chose ${MAX_MEETING_KINDS}. Untick one to choose another.`,
  privacy: 'The host sees your answers. Other people at the event do not.',
  /** P1819 review: when the field is hidden, the profile's own LinkedIn goes to the host with the answers; say so. */
  privacyWithProfileLinkedin: 'The host sees your answers and the LinkedIn link on your profile. Other people at the event do not.',
  missing: {
    linkedin: 'Enter your LinkedIn profile link, like linkedin.com/in/your-name.',
    frequency: 'Choose how often you host meetings.',
    kinds: `Choose one to ${MAX_MEETING_KINDS} meetings you lead.`,
  } satisfies Record<MeetingQuestionKey, string>,
} as const;

export function MeetingRegistrationQuestions({
  open, busy, asksLinkedin, onCancel, onSubmit, signedIn = true, initial = null, serverInvalid = null,
}: {
  open: boolean;
  busy: boolean;
  /** The profile has no LinkedIn (or the person is signed out): the field is shown and required. */
  asksLinkedin: boolean;
  onCancel: () => void;
  onSubmit: (answers: MeetingAnswers) => void;
  signedIn?: boolean;
  /** Answers saved before sign-up, or kept after a refusal: they fill the form. */
  initial?: MeetingAnswers | null;
  /** The server refused this question's answer; it is marked as missing. */
  serverInvalid?: MeetingQuestionKey | null;
}) {
  const id = useId();
  const [linkedinText, setLinkedinText] = useState('');
  const [frequency, setFrequency] = useState<HostingFrequency | null>(null);
  const [kinds, setKinds] = useState<string[]>([]);
  const [attempt, setAttempt] = useState<MeetingQuestionKey[] | null>(null);
  const form = useRef<HTMLDivElement>(null);

  useEffect(() => { if (open) setAttempt(serverInvalid ? [serverInvalid] : null); }, [open, serverInvalid]);
  useEffect(() => {
    if (!initial) return;
    setLinkedinText(initial.linkedin ?? '');
    setFrequency(initial.frequency);
    setKinds(initial.kinds.slice(0, MAX_MEETING_KINDS));
  }, [initial]);

  const missing = [...meetingMissingKeys({ linkedinText, frequency, kinds }, asksLinkedin),
    ...(serverInvalid && attempt?.includes(serverInvalid) ? [serverInvalid] : [])];
  const bad = (k: MeetingQuestionKey) => !!attempt?.includes(k) && missing.includes(k);
  const errorId = (k: MeetingQuestionKey) => `${id}-err-${k}`;
  const ring = (k: MeetingQuestionKey) => `rounded-lg border-2 p-3 ${bad(k) ? 'border-destructive' : 'border-transparent'}`;
  const errorLine = (k: MeetingQuestionKey) =>
    bad(k) ? <p id={errorId(k)} className="mt-2 text-sm text-destructive" role="alert" data-testid={`meeting-missing-${k}`}>{MEETING_COPY.missing[k]}</p> : null;

  useEffect(() => {
    const key = attempt?.[0];
    if (!key) return;
    const group = form.current?.querySelector<HTMLElement>(`[data-question="${key}"]`);
    group?.querySelector<HTMLElement>('input')?.focus({ preventScroll: true });
    group?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [attempt]);

  const toggleKind = (key: string) =>
    setKinds((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : cur.length >= MAX_MEETING_KINDS ? cur : [...cur, key]));

  const submit = () => {
    const now = meetingMissingKeys({ linkedinText, frequency, kinds }, asksLinkedin);
    setAttempt(now);
    if (now.length > 0 || !frequency) return;
    onSubmit({ linkedin: asksLinkedin ? normalizeLinkedinUrl(linkedinText) : null, frequency, kinds });
  };

  const atMax = kinds.length >= MAX_MEETING_KINDS;
  const buttonLabel = !signedIn ? CONTINUE_LABEL : busy ? 'Registering...' : FORM_TITLE;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" data-testid="meeting-registration-questions">
        <DialogHeader>
          <DialogTitle>{FORM_TITLE}</DialogTitle>
          <DialogDescription>{MEETING_COPY.lead}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5" ref={form}>
          {asksLinkedin && (
            <div className={ring('linkedin')} data-question="linkedin">
              <label htmlFor={`${id}-li`} className="mb-1 block text-sm font-medium">{MEETING_COPY.linkedinLabel}</label>
              <p className="mb-2 text-sm text-muted-foreground">{MEETING_COPY.linkedinHelp}</p>
              <Input
                id={`${id}-li`} className="h-10" type="url" inputMode="url" autoComplete="url" value={linkedinText}
                placeholder={MEETING_COPY.linkedinPlaceholder} onChange={(e) => setLinkedinText(e.target.value)}
                data-testid="meeting-linkedin" aria-invalid={bad('linkedin') ? true : undefined}
                aria-describedby={bad('linkedin') ? errorId('linkedin') : undefined}
              />
              {errorLine('linkedin')}
            </div>
          )}

          <fieldset className={ring('frequency')} data-question="frequency">
            <legend className="float-left mb-3 w-full p-0 text-sm font-medium">{MEETING_COPY.frequencyQuestion}</legend>
            <div className="clear-both space-y-2">
              {HOSTING_FREQUENCIES.map((f) => (
                <label key={f.value} className="flex min-h-10 cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm has-[:checked]:border-foreground">
                  <input
                    type="radio" name={`${id}-f`} checked={frequency === f.value} onChange={() => setFrequency(f.value)} className="mt-0.5"
                    data-testid={`meeting-frequency-${f.value}`} aria-invalid={bad('frequency') ? true : undefined}
                    aria-describedby={bad('frequency') ? errorId('frequency') : undefined}
                  />
                  <span>{f.label}</span>
                </label>
              ))}
              {errorLine('frequency')}
            </div>
          </fieldset>

          <fieldset className={ring('kinds')} data-question="kinds">
            <legend className="float-left mb-1 w-full p-0 text-sm font-medium">{MEETING_COPY.kindsQuestion}</legend>
            <p className="clear-both mb-3 text-sm text-muted-foreground" aria-live="polite" data-testid="meeting-kinds-help">
              {atMax ? MEETING_COPY.kindsFull : MEETING_COPY.kindsHelp}
            </p>
            <div className="space-y-4">
              {MEETING_KIND_GROUPS.map((g) => (
                <div key={g.group}>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.group}</p>
                  <div className="space-y-2">
                    {g.kinds.map((k) => {
                      const checked = kinds.includes(k.key);
                      return (
                        <label key={k.key} className={`flex min-h-10 items-start gap-3 rounded-lg border border-border p-3 text-sm has-[:checked]:border-foreground ${!checked && atMax ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
                          <input
                            type="checkbox" checked={checked} disabled={!checked && atMax} onChange={() => toggleKind(k.key)} className="mt-0.5"
                            data-testid={`meeting-kind-${k.key}`} aria-invalid={bad('kinds') ? true : undefined}
                            aria-describedby={bad('kinds') ? errorId('kinds') : undefined}
                          />
                          <span>{k.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
              {errorLine('kinds')}
            </div>
          </fieldset>

          <Button className="w-full" size="lg" onClick={submit} disabled={busy} data-testid="meeting-registration-submit">
            {buttonLabel}
          </Button>
          {!signedIn && <p className="-mt-2 text-center text-sm text-muted-foreground" data-testid="sign-in-line">{SIGN_IN_LINE}</p>}
          <p className="text-center text-sm text-muted-foreground" data-testid="meeting-privacy-line">{NAME_SHOWN_LINE} {asksLinkedin ? MEETING_COPY.privacy : MEETING_COPY.privacyWithProfileLinkedin}</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
