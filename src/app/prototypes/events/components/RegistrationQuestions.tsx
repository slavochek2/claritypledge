/**
 * @file RegistrationQuestions.tsx
 * @description P1529 §0, D24: the one step between tapping Register and having a seat, for a flow that asks (D16). Same form
 * for registering and for the waiting list; signed out it ends in Continue and sign-in comes next. Register is always
 * tappable and names what is missing (a disabled button is a dead control, P955). Closing it keeps the answers, and says so
 * if any were given. Wording: registration-copy.ts (founder, 2026-11-05). A try with answers missing marks each missing question
 * itself (outline, its own line, aria-invalid on the inputs) and focuses the first after the render; the old summary under the form is gone, it said the same lines twice.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { CanvasTiming } from '@/app/types/event-fields';
import { formatDoorsTime } from '../event-doors';
import { choicesOf, participationOf, type JoinChoice, type PhoneKind, type PrepChoice, type RegistrationAnswers } from '@/app/data/registration-answer-model';
import { laterAllowed } from '@/app/data/hike-answer-model';
import { ROUND_UPDATE_CONSENT } from '@/app/components/session/capture-copy';
import * as copy from './registration-copy';

/** The event page's "x of y seats left" appears once this many people are registered (founder, UAT round 1). No bar. */
export const SEATS_LEFT_FROM_REGISTERED = 8;

export function PlacesLeftLine({ left, limit }: { left: number | null; limit: number | null }) {
  if (left === null || limit === null || left <= 0 || limit - left < SEATS_LEFT_FROM_REGISTERED) return null;
  return (
    <p className="mt-2 text-center text-sm text-muted-foreground" data-testid="places-left">
      <Trans>{left} of {limit} seats left</Trans>
    </p>
  );
}

function ChoiceRow({ name, checked, label, onSelect, testId, errorId }: { name: string; checked: boolean; label: string; onSelect: () => void; testId?: string; errorId?: string }) {
  return (
    <label className="flex min-h-10 cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm has-[:checked]:border-foreground">
      <input type="radio" name={name} checked={checked} onChange={onSelect} className="mt-0.5" data-testid={testId} aria-invalid={errorId ? true : undefined} aria-describedby={errorId} />
      <span>{label}</span>
    </label>
  );
}

type QuestionKey = 'join' | 'prep' | 'recording' | 'phone';

/** Which required questions are unanswered, in the form's order (the prep question only exists once the first is answered). */
export function missingKeys(join: JoinChoice | null, prep: PrepChoice | null, phone: PhoneKind | null, accepted: boolean): QuestionKey[] {
  const out: QuestionKey[] = [];
  if (!join) out.push('join');
  else if (!prep) out.push('prep');
  if (!accepted) out.push('recording');
  if (!phone) out.push('phone');
  return out;
}

export function missingLines(join: JoinChoice | null, prep: PrepChoice | null, phone: PhoneKind | null, accepted: boolean): string[] {
  return missingKeys(join, prep, phone, accepted).map(k => copy.MISSING[k]);
}

/** After the render a Register attempt triggered: the first missing question takes focus (no jump), then scrolls to centre. */
function useFocusFirstMissing(form: React.RefObject<HTMLElement | null>, attempt: { keys: QuestionKey[] } | null) {
  useEffect(() => {
    const key = attempt?.keys[0];
    if (!key) return;
    const group = form.current?.querySelector<HTMLElement>(`[data-question="${key}"]`);
    group?.querySelector<HTMLElement>('input, button[role="checkbox"]')?.focus({ preventScroll: true });
    group?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [attempt, form]);
}

export function RegistrationQuestions({
  open, datetime, timezone, canvasTiming = 'at_event', busy, onCancel, onSubmit, mode = 'register', listed = false, signedIn = true, initial = null, initialPrep = null,
}: {
  open: boolean;
  datetime: string;
  timezone?: string | null;
  /** E3: where the canvas is made; wording of the prepare question follows it. */
  canvasTiming?: CanvasTiming;
  busy: boolean;
  onCancel: () => void;
  /** R20: `now` is true when the person chose to do the preparation now (they continue to the preparation page after the seat). */
  onSubmit: (answers: RegistrationAnswers, extra?: { prep: PrepChoice }) => void;
  /** The waiting list uses the same form; only its title, button and closing line change. */
  mode?: 'register' | 'waitlist';
  /** P1927: already on the waiting list: the form changes the answers (title and button say so). */
  listed?: boolean;
  /** Signed out: the form ends in Continue and the sign-in line, and nothing is sent. */
  signedIn?: boolean;
  /** Answers saved before sign-up: they fill the form. */
  initial?: RegistrationAnswers | null;
  /** R20: the UI choice kept with the saved answers (now / later / event). */
  initialPrep?: PrepChoice | null;
}) {
  useLanguage();
  const id = useId();
  const [join, setJoin] = useState<JoinChoice | null>(null);
  const [prep, setPrep] = useState<PrepChoice | null>(null);
  const [phone, setPhone] = useState<PhoneKind | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [hope, setHope] = useState('');
  // The questions that were visible and missing at the last Register; null before any try. One at a time is neutral until the next try.
  const [attempt, setAttempt] = useState<{ keys: QuestionKey[] } | null>(null);
  // Changing the join answer resets prep: the NEW prep question is neutral until the next Register (the attempt's keys stay put, so focus does not move).
  const [prepFresh, setPrepFresh] = useState(false);
  // R20: "later" needs the 24-hour reminder to be certain (the hike's rule), read once per opening.
  const [laterOffered, setLaterOffered] = useState(() => laterAllowed(datetime, Date.now()));
  useEffect(() => { if (open) setLaterOffered(laterAllowed(datetime, Date.now())); }, [open, datetime]);
  const missingKeyList = missingKeys(join, prep, phone, accepted);
  const form = useRef<HTMLDivElement>(null);
  // A question shows its error if it was missing at the last try and still is: answering clears it, a question revealed later stays neutral.
  const bad = (k: QuestionKey) => !(k === 'prep' && prepFresh) && !!attempt?.keys.includes(k) && missingKeyList.includes(k);
  const errorId = (k: QuestionKey) => `${id}-err-${k}`;
  const invalidProps = (k: QuestionKey) => (bad(k) ? { 'aria-invalid': true as const, 'aria-describedby': errorId(k) } : {});
  const rowError = (k: QuestionKey) => (bad(k) ? errorId(k) : undefined);
  // Padding and a border are always present (transparent when valid) so the outline appearing shifts nothing.
  const ring = (k: QuestionKey) => `rounded-lg border-2 p-3 ${bad(k) ? 'border-destructive' : 'border-transparent'}`;
  const errorLine = (k: QuestionKey, text: string) =>
    bad(k) ? <p id={errorId(k)} className="mt-2 text-sm text-destructive" role="alert" data-testid={`missing-${k}`}>{text}</p> : null;
  const waitlist = mode === 'waitlist';
  // Reopened after a close: the answers given stay, the "you have not answered" lines from the earlier try do not.
  useEffect(() => { if (open) { setAttempt(null); setPrepFresh(false); } }, [open]);
  useFocusFirstMissing(form, attempt);
  useEffect(() => {
    const c = initial ? choicesOf(initial) : null;
    if (!initial || !c) return;
    // R20: with the canvas at the event a stored "home" is shown as "later" (and dropped when "later" is no longer offered).
    const mapped = c.prep === 'home' && canvasTiming === 'at_event' ? 'later' : c.prep;
    // The kept choice stands only if it still maps to the stored answers (for an observer that includes where they prepare).
    const keptMatches = !!initialPrep && (() => { const p = participationOf(c.join, initialPrep); return p.participation === initial.participation && p.observerPrep === initial.observerPrep; })();
    const kept = canvasTiming === 'at_event' && initialPrep && keptMatches ? initialPrep : mapped;
    const restored = kept === 'later' && !laterOffered ? null : kept;
    setJoin(c.join); setPrep(restored); setPhone(initial.phone); setAccepted(true); setHope(initial.hope);
    // `laterOffered` is not a dependency on purpose: the effect below clears a "later" that is no longer offered.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial, initialPrep, canvasTiming]);
  useEffect(() => { if (!laterOffered && prep === 'later') setPrep(null); }, [laterOffered, prep]);

  const chooseJoin = (next: JoinChoice) => {
    if (next === join) return;
    setJoin(next);
    setPrep(null); // the second question depends on the first answer
    setPrepFresh(true);
  };
  const answered = !!(join || prep || phone || accepted || hope.trim());
  const close = () => {
    if (answered) toast(waitlist ? copy.WAITLIST_CLOSED_UNFINISHED : copy.CLOSED_UNFINISHED);
    onCancel();
  };
  const submit = () => {
    // A form left open across the cutoff: "later" is re-checked at the moment of submit, and when it is no longer allowed the
    // choice is cleared and the prep question shows as missing, like any unanswered question.
    if (prep === 'later' && !laterAllowed(datetime, Date.now())) {
      setLaterOffered(false); setPrep(null); setPrepFresh(false);
      setAttempt({ keys: missingKeys(join, null, phone, accepted) });
      return;
    }
    setAttempt({ keys: missingKeyList }); setPrepFresh(false);
    if (!join || !prep || !phone || !accepted) return;
    onSubmit({ ...participationOf(join, prep), phone, hope, recordingAccepted: true }, { prep });
  };

  const doors = formatDoorsTime(datetime, timezone, 30);
  const words = copy.questionsFormWords({ waitlist, listed, busy, signedIn, registerTitle: copy.FORM_TITLE });
  const buttonLabel = words.button;

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) close(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" data-testid="registration-questions">
        <DialogHeader>
          <DialogTitle>{words.title}</DialogTitle>
          <DialogDescription>{copy.FORM_LINE}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5" ref={form}>
          <fieldset className={`${ring('join')}`} data-question="join">
            <legend className="float-left mb-3 w-full p-0 text-sm font-medium">{copy.JOIN_QUESTION}</legend>
            <div className="clear-both space-y-2">
              {copy.JOIN_OPTIONS.map(o => (
                <ChoiceRow key={o.value} name={`${id}-j`} checked={join === o.value} label={o.label} onSelect={() => chooseJoin(o.value)} testId={`join-${o.value}`} errorId={rowError('join')} />
              ))}
              {errorLine('join', copy.MISSING.join)}
            </div>
          </fieldset>
          {join && (
            <fieldset className={`${ring('prep')}`} data-testid="prep-question" data-question="prep">
              <legend className="float-left mb-3 w-full p-0 text-sm font-medium">{copy.prepQuestion(join, canvasTiming)}</legend>
              <div className="clear-both space-y-2">
                {copy.prepOptions(join, doors, canvasTiming, laterOffered).map(o => (
                  <ChoiceRow key={o.value} name={`${id}-p-${join}`} checked={prep === o.value} label={o.label} onSelect={() => setPrep(o.value)} testId={`prep-${o.value}`} errorId={rowError('prep')} />
                ))}
                {errorLine('prep', copy.MISSING.prep)}
              </div>
            </fieldset>
          )}
          <div data-question="recording" className={ring('recording')}>
            <label className="flex min-h-10 cursor-pointer items-start gap-3 text-sm">
              <Checkbox checked={accepted} onCheckedChange={v => setAccepted(v === true)} className="mt-0.5" data-testid="recording-accept" {...invalidProps('recording')} />
              <span data-testid="recording-label">{ROUND_UPDATE_CONSENT}</span>
            </label>
            {errorLine('recording', copy.MISSING.recording)}
          </div>
          <fieldset className={`${ring('phone')}`} data-question="phone">
            <legend className="float-left mb-3 w-full p-0 text-sm font-medium">{copy.PHONE_QUESTION}</legend>
            <div className="clear-both space-y-2">
              {copy.PHONES.map(o => (
                <ChoiceRow key={o.value} name={`${id}-m`} checked={phone === o.value} label={o.label} onSelect={() => setPhone(o.value)} errorId={rowError('phone')} />
              ))}
              {phone === 'other' && (
                <p className="text-sm text-muted-foreground" data-testid="bring-own-mic">{copy.BRING_OWN_MIC}</p>
              )}
              {errorLine('phone', copy.MISSING.phone)}
            </div>
          </fieldset>
          <div>
            <label htmlFor={`${id}-hope`} className="mb-2 block text-sm font-medium">{copy.HOPE_QUESTION}</label>
            <Input id={`${id}-hope`} value={hope} maxLength={500} onChange={e => setHope(e.target.value)} />
          </div>
          <Button className="w-full" size="lg" onClick={submit} disabled={busy} data-testid="registration-submit">
            {buttonLabel}
          </Button>
          {!signedIn && <p className="-mt-2 text-center text-sm text-muted-foreground" data-testid="sign-in-line">{waitlist ? copy.WAITLIST_SIGN_IN_LINE : copy.SIGN_IN_LINE}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
