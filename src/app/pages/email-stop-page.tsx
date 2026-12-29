/**
 * @file email-stop-page.tsx
 * @description P1815: "Unsubscribe or choose emails" — the page behind the link in every notification email.
 * Public, no sign-in. Opening it only describes what the link offers; nothing stops until the button is pressed.
 * Route: /emails/stop?ticket=<ticket>. The ticket is a credential: its parameter is named `ticket` so the Sentry and
 * Mixpanel address redaction covers it (src/lib/url-token-redaction.ts, index.html), and the page takes it out of the
 * address once read, so it is not left in history or in a later page's referrer.
 */
import { useLanguage } from "@/i18n/use-language";
import { copyOf } from "@/i18n/copy";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ClarityPageLoader } from "@/components/ui/clarity-loader";
import { PageFrame, PageHeader } from "@/app/components/layout/page-header";
import {
  describeEmailStop,
  stopEmails,
  type StopDescription,
} from "@/app/data/email-preferences-service";
import { ALWAYS_SENT_LINE } from "@/app/components/settings/emails-copy";
import { doneMessage } from "@/app/pages/email-stop-copy";
import { useAuth } from "@/auth";

const SETTINGS_URL = "/settings#emails";
const SIGN_IN_URL = "/login?redirect=/settings%23emails";
const KIND_LABELS: Record<string, string> = copyOf(() => ({ messages: t`Messages`, event_reminders: t`Event reminders` }));

type Phase =
  | { name: "loading" }
  | { name: "expired" }
  | { name: "error" }
  | { name: "form"; description: StopDescription }
  | { name: "done"; stopped: string[]; muted: string[] };

function Expired() {
  const { user } = useAuth();
  return (
    <div className="space-y-4">
      <p><Trans>This link has expired. Choose your emails in Settings.</Trans></p>
      <Button asChild>
        {/* Already signed in: straight to Settings, no sign-in detour (founder 2026-12-09). */}
        {user ? <Link to={SETTINGS_URL}><Trans>Open Settings</Trans></Link> : <Link to={SIGN_IN_URL}><Trans>Sign in to choose emails</Trans></Link>}
      </Button>
    </div>
  );
}

/** A failed describe (server or network) says nothing about the link, so it is never shown as expired. */
function DescribeFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="space-y-4">
      <p><Trans>Something went wrong. Try again.</Trans></p>
      <Button type="button" onClick={onRetry}><Trans>Try again</Trans></Button>
    </div>
  );
}

function Done({ stopped, muted }: { stopped: string[]; muted: string[] }) {
  useLanguage();
  const { before, after } = doneMessage(stopped, muted);
  return (
    <p>
      {before}
      <Link to="/settings#emails" className="text-blue-600 hover:underline"><Trans>Settings</Trans></Link>
      {after}
    </p>
  );
}

function CheckRow({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex min-h-10 items-center gap-3">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <label htmlFor={id} className="text-sm cursor-pointer">{label}</label>
    </div>
  );
}

function StopForm({ description, token, onDone, onExpired }: {
  description: StopDescription;
  token: string;
  onDone: (stopped: string[], muted: string[]) => void;
  onExpired: () => void;
}) {
  useLanguage();
  // Every kind starts checked; a chat starts unchecked.
  const [kinds, setKinds] = useState<Record<string, boolean>>(
    Object.fromEntries(description.preferences.map((p) => [p.key, true])),
  );
  const [chats, setChats] = useState<Record<string, boolean>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const press = async () => {
    if (busy) return;
    const preferences = Object.keys(kinds).filter((k) => kinds[k]);
    const chatIds = Object.keys(chats).filter((c) => chats[c]);
    if (preferences.length === 0 && chatIds.length === 0) {
      setMessage(t`Nothing is checked.`);
      return;
    }
    setMessage(null);
    setBusy(true);
    try {
      const result = await stopEmails(token, preferences, chatIds);
      if (result.ok) onDone(result.stopped, result.muted);
      else onExpired();
    } catch {
      setMessage(t`Something went wrong. Try again.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        {description.preferences.map((p) => (
          <CheckRow
            key={p.key}
            id={`stop-${p.key}`}
            label={KIND_LABELS[p.key] ?? p.key}
            checked={kinds[p.key] ?? false}
            onChange={(v) => setKinds((k) => ({ ...k, [p.key]: v }))}
          />
        ))}
        {description.chats.map((c) => (
          <CheckRow
            key={c.id}
            id={`mute-${c.id}`}
            label={t`Only mute "${c.title}"`}
            checked={chats[c.id] ?? false}
            onChange={(v) => setChats((m) => ({ ...m, [c.id]: v }))}
          />
        ))}
      </div>
      <p className="text-sm text-muted-foreground">{ALWAYS_SENT_LINE}</p>
      <Button type="button" onClick={press} aria-disabled={busy} className={busy ? "opacity-60" : undefined}>
        {busy ? t`Stopping…` : t`Stop the checked emails`}
      </Button>
      {message && <p role="status" className="text-sm text-destructive">{message}</p>}
    </div>
  );
}

/**
 * The ticket, kept for the history entry that brought it. On a full page load the app shell mounts this page again
 * after it has taken the ticket out of the address, so a copy in component state alone was lost and every link from
 * an email showed "expired". Kept in memory only: a reload or another history entry does not get it.
 */
let heldTicket: { ticket: string; entry: number } | null = null;

function historyEntry(): number | null {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === "number" ? idx : null;
}

function takeTicket(fromAddress: string | null): string | null {
  const entry = historyEntry();
  if (fromAddress) {
    heldTicket = entry === null ? null : { ticket: fromAddress, entry };
    return fromAddress;
  }
  return heldTicket && heldTicket.entry === entry ? heldTicket.ticket : null;
}

export function EmailStopPage() {
  useLanguage();
  const [params, setParams] = useSearchParams();
  // Read once: the address loses the ticket right after (below), and the page keeps working from this copy.
  const [token] = useState(() => takeTicket(params.get("ticket")));
  useEffect(() => {
    if (!params.has("ticket")) return;
    const rest = new URLSearchParams(params);
    rest.delete("ticket");
    setParams(rest, { replace: true });
  }, [params, setParams]);
  const [phase, setPhase] = useState<Phase>(token ? { name: "loading" } : { name: "expired" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    describeEmailStop(token)
      .then((r) => {
        if (!cancelled) setPhase(r.ok ? { name: "form", description: r.description } : { name: "expired" });
      })
      .catch(() => !cancelled && setPhase({ name: "error" }));
    return () => {
      cancelled = true;
    };
  }, [token, attempt]);

  const retry = () => {
    setPhase({ name: "loading" });
    setAttempt((n) => n + 1);
  };

  if (phase.name === "loading") return <ClarityPageLoader />;

  return (
    <PageFrame size="reading">
      <PageHeader title={t`Unsubscribe or choose emails`} />
      {phase.name === "expired" && <Expired />}
      {phase.name === "error" && <DescribeFailed onRetry={retry} />}
      {phase.name === "done" && <Done stopped={phase.stopped} muted={phase.muted} />}
      {phase.name === "form" && token && (
        <StopForm
          description={phase.description}
          token={token}
          onDone={(stopped, muted) => setPhase({ name: "done", stopped, muted })}
          onExpired={() => setPhase({ name: "expired" })}
        />
      )}
    </PageFrame>
  );
}
