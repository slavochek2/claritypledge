/**
 * @file MeetingRegistrationQuestions.tsx
 * @description P1819, redesigned by P1858: the step between tapping "Reserve a seat" and having a seat on an event whose host
 * switched on the meeting questions. Three quick questions that fit one phone screen: how often the person leads high-stakes
 * meetings, which ones (tap, or add your own; not asked on "Never"), and LinkedIn when the profile has none or is unknown.
 * A try with answers missing marks each question itself and focuses the first; there is no disabled submit. A refusal from the
 * server marks the question it names (`serverInvalid`).
 */
import { useLanguage } from '@/i18n/use-language';
import { copyOf, follow } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useId, useRef, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  addOwnMeeting, FORM_MEETING_KINDS, HIGH_STAKES_FREQUENCIES, MAX_OWN_MEETING_LENGTH, MAX_OWN_MEETINGS, formMeetingLabel,
  meetingMissingKeys, normalizeLinkedinUrl, type HighStakesFrequency, type MeetingAnswers, type MeetingQuestionKey,
} from '@/app/data/meeting-question-model';
import { NAME_SHOWN_LINE, SIGN_IN_LINE, WAITLIST_SIGN_IN_LINE, questionsFormWords } from './registration-copy';

/** The page button's own words, as on a hike's form. */
let FORM_TITLE = follow(() => t`Reserve a seat`, (words) => { FORM_TITLE = words; });

/** Questions, order and the two closing lines: founder, 2026-12-16 (P1858). [FOUNDER DECISION: the `missing` lines, proposed at /dev.] */
export const MEETING_COPY = copyOf(() => ({
  frequencyQuestion: t`How often do you lead high-stakes meetings?`,
  kindsQuestion: t`Which of your meetings are high-stakes?`,
  kindsHint: t`Pick all that apply.`,
  addOwn: t`Add your own`,
  linkedinLabel: t`Your LinkedIn profile`,
  linkedinPlaceholder: 'linkedin.com/in/your-name',
  /** Only when the field is hidden: the profile's own link goes to the host without the person typing it here. */
  linkedinOnFile: t`The host also sees the LinkedIn link on your profile.`,
  missing: {
    frequency: t`Choose how often.`,
    kinds: t`Choose at least one, or add your own.`,
    linkedin: t`Enter your LinkedIn profile link, like linkedin.com/in/your-name.`,
  } satisfies Record<MeetingQuestionKey, string>,
} as const));

/**
 * The two questions look different before anyone taps (founder, 2026-12-16): one answer is a joined bar, several are separate
 * buttons with a tick box. Each option is a native radio or checkbox inside its label, so the keyboard and screen readers work as usual.
 */
const OPTION = 'relative inline-flex min-h-10 cursor-pointer items-center border text-sm '
  + 'has-[:checked]:border-blue-600 has-[:checked]:bg-blue-50 has-[:checked]:text-blue-700 '
  + 'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-600 has-[:focus-visible]:ring-offset-1 '
  // Windows contrast themes drop colours and shadows: a thick border says selected, an outline says focused.
  + 'outline-2 outline-offset-2 outline-transparent has-[:focus-visible]:outline forced-colors:has-[:checked]:border-4';
const CHIP = `${OPTION} max-w-full gap-1.5 rounded-full border-border px-2.5`;
// Neighbours share one border line; the chosen or focused one is drawn on top, so its whole outline shows.
const SEGMENT = `${OPTION} -ml-px flex-auto justify-center border-border text-balance px-1 py-0.5 text-center leading-tight first:ml-0 first:rounded-l-lg last:rounded-r-lg `
  + 'has-[:checked]:z-10 has-[:focus-visible]:z-20 sm:px-3';
const OPTION_INPUT = 'peer absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0';

/** The tick box drawn beside a native checkbox, which lies invisibly over the whole button. */
const TickBox = () => (
  <span aria-hidden className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-muted-foreground text-transparent peer-checked:border-blue-600 peer-checked:bg-blue-600 peer-checked:text-white">
    <Check className="h-3 w-3" strokeWidth={3} />
  </span>
);

export function MeetingRegistrationQuestions({
  open, busy, asksLinkedin, onCancel, onSubmit, signedIn = true, initial = null, serverInvalid = null, mode = 'register', listed = false,
}: {
  open: boolean;
  busy: boolean;
  /** P1927: the event is full; the same form joins the waiting list (the list is not a place, so no name line). */
  mode?: 'register' | 'waitlist';
  /** P1927: already on the waiting list: the form changes the answers (title and button say so). */
  listed?: boolean;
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
  useLanguage();
  const id = useId();
  const [linkedinText, setLinkedinText] = useState('');
  const [frequency, setFrequency] = useState<HighStakesFrequency | null>(null);
  const [meetings, setMeetings] = useState<{ kinds: string[]; own: string[] }>({ kinds: [], own: [] });
  /** The "add your own" field: null when closed, else what is typed in it. */
  const [ownText, setOwnText] = useState<string | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const [attempt, setAttempt] = useState<MeetingQuestionKey[] | null>(null);
  const form = useRef<HTMLDivElement>(null);

  useEffect(() => { if (open) setAttempt(serverInvalid ? [serverInvalid] : null); }, [open, serverInvalid]);
  useEffect(() => {
    if (!initial) return;
    setLinkedinText(initial.linkedin ?? '');
    setFrequency(initial.frequency);
    setMeetings({ kinds: initial.kinds, own: initial.own });
    setOwnText(null);
  }, [initial]);

  // Text still in the field counts: nothing the person typed is lost when they go straight to the button.
  const given = addOwnMeeting(meetings, ownText ?? '');
  const missing = [...meetingMissingKeys({ linkedinText, frequency, ...given }, asksLinkedin),
    ...(serverInvalid && attempt?.includes(serverInvalid) ? [serverInvalid] : [])];
  const bad = (k: MeetingQuestionKey) => !!attempt?.includes(k) && missing.includes(k);
  const errorId = (k: MeetingQuestionKey) => `${id}-err-${k}`;
  const invalidProps = (k: MeetingQuestionKey) => (bad(k) ? { 'aria-invalid': true, 'aria-describedby': errorId(k) } : {});
  const errorLine = (k: MeetingQuestionKey) =>
    bad(k) ? <p id={errorId(k)} className="mt-1 text-sm text-destructive" role="alert" data-testid={`meeting-missing-${k}`}>{MEETING_COPY.missing[k]}</p> : null;

  useEffect(() => {
    const key = attempt?.[0];
    if (!key) return;
    const group = form.current?.querySelector<HTMLElement>(`[data-question="${key}"]`);
    group?.querySelector<HTMLElement>('input')?.focus({ preventScroll: true });
    group?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [attempt]);

  const toggleKind = (key: string) =>
    setMeetings((m) => ({ ...m, kinds: m.kinds.includes(key) ? m.kinds.filter((k) => k !== key) : [...m.kinds, key] }));
  const refocus = () => {
    // What had the focus (the field, or a removed meeting) leaves the page, so the focus goes to the field when it is
    // open, else to "Add your own". After the fifth that button is gone too, and the focus goes to the last one added.
    requestAnimationFrame(() => {
      const added = form.current?.querySelectorAll<HTMLElement>('[data-testid="meeting-own"]');
      const field = form.current?.querySelector<HTMLElement>('[data-testid="meeting-own-input"]');
      (field ?? addButton.current ?? added?.[added.length - 1])?.focus({ preventScroll: true });
    });
  };
  const closeOwn = () => { setOwnText(null); refocus(); };
  const removeOwn = (name: string) => {
    setMeetings((m) => ({ ...m, own: m.own.filter((o) => o !== name) }));
    refocus();
  };
  const addOwn = () => { setMeetings(given); closeOwn(); };
  const chooseFrequency = (value: HighStakesFrequency) => {
    setFrequency(value);
    // "Never" hides the open field: keep what was typed and close it, or it would come back and take the focus.
    if (value === 'hs_never' && ownText !== null) { setMeetings(given); setOwnText(null); }
  };

  const submit = () => {
    const now = meetingMissingKeys({ linkedinText, frequency, ...given }, asksLinkedin);
    setAttempt(now);
    if (now.length > 0 || !frequency) return;
    setMeetings(given);
    setOwnText(null);
    const leads = frequency !== 'hs_never';
    onSubmit({
      linkedin: asksLinkedin ? normalizeLinkedinUrl(linkedinText) : null,
      frequency, kinds: leads ? given.kinds : [], own: leads ? given.own : [],
    });
  };

  // An answer kept from elsewhere may name a meeting the form does not offer; it is shown, so it can be taken out.
  const offered = [...FORM_MEETING_KINDS,
    ...meetings.kinds.filter((k) => !FORM_MEETING_KINDS.some((f) => f.key === k)).map((k) => ({ key: k, label: formMeetingLabel(k) }))];
  const waitlist = mode === 'waitlist';
  // The list is not a place, so no name line there; the LinkedIn-on-file note stays in both modes.
  const onFile = asksLinkedin ? null : MEETING_COPY.linkedinOnFile;
  const privacyLine = waitlist ? onFile : onFile ? `${NAME_SHOWN_LINE} ${onFile}` : NAME_SHOWN_LINE;
  const words = questionsFormWords({ waitlist, listed, busy, signedIn, registerTitle: FORM_TITLE });
  const buttonLabel = words.button;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent
        className="max-h-[100dvh] gap-4 overflow-y-auto p-4 sm:max-h-[90dvh] sm:gap-4 sm:p-6"
        data-testid="meeting-registration-questions"
        onEscapeKeyDown={(e) => { if (ownText !== null) { e.preventDefault(); closeOwn(); } }}
        aria-describedby={undefined}
      >
        <DialogHeader className="text-left">
          <DialogTitle>{words.title}</DialogTitle>
        </DialogHeader>
        <div className="min-w-0 space-y-6" ref={form}>
          <fieldset className="min-w-0" data-question="frequency">
            <legend className="mb-3 p-0 text-sm font-medium">{MEETING_COPY.frequencyQuestion}</legend>
            <div className="flex">
              {HIGH_STAKES_FREQUENCIES.map((f) => (
                <label key={f.value} className={SEGMENT}>
                  <input
                    type="radio" name={`${id}-f`} checked={frequency === f.value} onChange={() => chooseFrequency(f.value)} className={OPTION_INPUT}
                    data-testid={`meeting-frequency-${f.value}`} {...invalidProps('frequency')}
                  />
                  <span>{f.label}</span>
                </label>
              ))}
            </div>
            {errorLine('frequency')}
          </fieldset>

          {frequency !== 'hs_never' && (
            <fieldset className="min-w-0" data-question="kinds">
              <legend className="mb-3 p-0 text-sm font-medium">
                {MEETING_COPY.kindsQuestion}
                <span className="mt-0.5 block font-normal text-muted-foreground">{MEETING_COPY.kindsHint}</span>
              </legend>
              <div className="flex flex-wrap gap-x-2 gap-y-2.5">
                {offered.map((k) => (
                  <label key={k.key} className={CHIP}>
                    <input
                      type="checkbox" checked={meetings.kinds.includes(k.key)} onChange={() => toggleKind(k.key)} className={OPTION_INPUT}
                      data-testid={`meeting-kind-${k.key}`} {...invalidProps('kinds')}
                    />
                    <TickBox />
                    <span>{k.label}</span>
                  </label>
                ))}
                {meetings.own.map((name) => (
                  <label key={name} className={CHIP}>
                    <input type="checkbox" checked onChange={() => removeOwn(name)} className={OPTION_INPUT} data-testid="meeting-own" />
                    <TickBox />
                    <span className="min-w-0 py-1 [overflow-wrap:anywhere]">{name}</span>
                    <X className="h-4 w-4 shrink-0" aria-hidden />
                  </label>
                ))}
                {ownText === null && meetings.own.length < MAX_OWN_MEETINGS && (
                  <button
                    type="button" ref={addButton} onClick={() => setOwnText('')} data-testid="meeting-add-own"
                    className="inline-flex min-h-10 items-center gap-1 rounded-full border border-dashed border-blue-600 px-3 text-sm text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1"
                  >
                    <Plus className="h-4 w-4" aria-hidden />{MEETING_COPY.addOwn}
                  </button>
                )}
                {ownText !== null && (
                  <div className="flex w-full gap-2">
                    {/* 16px text on phones: iOS zooms the page into a smaller field. */}
                    <Input
                      autoFocus className="h-10 min-w-0 flex-1 text-base sm:text-sm" value={ownText} maxLength={MAX_OWN_MEETING_LENGTH}
                      aria-label={MEETING_COPY.addOwn} enterKeyHint="done" autoComplete="off" data-testid="meeting-own-input"
                      onChange={(e) => setOwnText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addOwn(); } }}
                    />
                    <Button type="button" variant="outline" className="h-10" onClick={addOwn} data-testid="meeting-own-add"><Trans>Add</Trans></Button>
                  </div>
                )}
              </div>
              {errorLine('kinds')}
            </fieldset>
          )}

          {asksLinkedin && (
            <div data-question="linkedin">
              <label htmlFor={`${id}-li`} className="mb-2 block text-sm font-medium">{MEETING_COPY.linkedinLabel}</label>
              <Input
                id={`${id}-li`} className="h-10 text-base sm:text-sm" type="url" inputMode="url" autoComplete="url" value={linkedinText}
                placeholder={MEETING_COPY.linkedinPlaceholder} onChange={(e) => setLinkedinText(e.target.value)}
                data-testid="meeting-linkedin" {...invalidProps('linkedin')}
              />
              {errorLine('linkedin')}
            </div>
          )}

          <Button className="w-full" size="lg" onClick={submit} disabled={busy} data-testid="meeting-registration-submit">
            {buttonLabel}
          </Button>
          <div className="!mt-2 text-balance text-center text-xs text-muted-foreground">
            {!signedIn && <p data-testid="sign-in-line">{waitlist ? WAITLIST_SIGN_IN_LINE : SIGN_IN_LINE}</p>}
            {privacyLine && <p data-testid="meeting-privacy-line">{privacyLine}</p>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
