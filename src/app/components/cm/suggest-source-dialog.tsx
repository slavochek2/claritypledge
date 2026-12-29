/**
 * @file suggest-source-dialog.tsx
 * @description P1447: "Suggest a source" on /cm. A one-link form (optional short note) that anyone,
 * signed in or not, can send. The link is stored for the founder to review and is never fetched,
 * previewed or published from here — the confirmation says so plainly.
 */
import { useLanguage } from "@/i18n/use-language";
import { copyOf } from "@/i18n/copy";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { useRef, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  looksLikeSourceUrl,
  SOURCE_NOTE_MAX,
  SOURCE_URL_MAX,
  submitCalendarSource,
  type SubmitSourceResult,
} from "@/app/data/calendar-sources";

type Phase = "editing" | "saving" | "saved";

const ERROR_TEXT: Record<Exclude<SubmitSourceResult, "ok">, string> = copyOf(() => ({
  "invalid-link": t`That doesn't look like a web link. Paste the full address, starting with https://`,
  "rate-limited": t`Lots of suggestions came in this hour. Please try again a little later.`,
  failed: t`Something went wrong and it wasn't sent. Please try again.`,
}));

export function SuggestSourceDialog() {
  useLanguage();
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("editing");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Bumped on every close: a reply that lands after the dialog closed belongs to a form the
  // visitor already left, so it must not decide what the next open shows.
  const attempt = useRef(0);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) return;
    attempt.current += 1;
    setError(null);
    if (phase !== "editing") {
      setPhase("editing");
      setUrl("");
      setNote("");
    }
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!looksLikeSourceUrl(url)) {
      setError(ERROR_TEXT["invalid-link"]);
      return;
    }
    setError(null);
    setPhase("saving");
    const mine = attempt.current;
    const result = await submitCalendarSource(url, note);
    if (mine !== attempt.current) return;
    if (result === "ok") {
      setPhase("saved");
    } else {
      setPhase("editing");
      setError(ERROR_TEXT[result]);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={t`Suggest a source`}
          data-testid="cm-suggest-source"
          className="flex h-10 min-w-10 shrink-0 items-center justify-center gap-1 rounded-md px-1 text-sm sm:px-2 font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950"
        >
          {/* A bare "+" on phones read as the embedded calendar's own add-event button. */}
          <Plus className="hidden h-4 w-4 sm:block" aria-hidden="true" />
          <span className="sm:hidden"><Trans>Add event source</Trans></span>
          <span className="hidden sm:inline"><Trans>Suggest a source</Trans></span>
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        {phase === "saved" ? (
          <div data-testid="cm-suggest-source-saved">
            <DialogHeader>
              <DialogTitle><Trans>Thanks, it's on the list</Trans></DialogTitle>
              <DialogDescription>
                <Trans>We look through suggestions regularly and add the ones that fit the calendar.</Trans>
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 flex justify-end">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                <Trans>Close</Trans>
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <DialogHeader>
              <DialogTitle><Trans>Suggest a source</Trans></DialogTitle>
              <DialogDescription>
                <Trans>Know a page or group that lists Chiang Mai events? Send us the link.</Trans>
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-3">
              <div className="space-y-1">
                <label htmlFor="cm-source-url" className="text-sm font-medium">
                  <Trans>Link</Trans>
                </label>
                <Input
                  id="cm-source-url"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  placeholder="https://"
                  maxLength={SOURCE_URL_MAX}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  aria-invalid={error !== null}
                  aria-describedby={error ? "cm-source-error" : undefined}
                  required
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="cm-source-note" className="text-sm font-medium">
                  <Trans>Note <span className="font-normal text-muted-foreground">(optional)</span></Trans>
                </label>
                <Textarea
                  id="cm-source-note"
                  rows={2}
                  maxLength={SOURCE_NOTE_MAX}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
              {error && (
                <p id="cm-source-error" role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {error}
                </p>
              )}
            </div>
            <div className="mt-4 flex justify-end">
              <Button
                type="submit"
                disabled={phase === "saving"}
              >
                {phase === "saving" ? t`Sending…` : t`Send`}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
