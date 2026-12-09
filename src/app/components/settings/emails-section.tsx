/**
 * @file emails-section.tsx
 * @description P1815: the "Emails" section of Settings. A switch per notification kind, the newsletter
 * link, the line about mail that is always sent, and the chats this person muted.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  getMutedChats,
  getStoppedEmailKinds,
  setEmailPreference,
  unmuteChat,
  type EmailPreference,
} from "@/app/data/email-preferences-service";
import { getMyChats } from "@/app/data/chat-service";
import { chatTitle } from "@/app/pages/chat/chat-view-model";

import { ALWAYS_SENT_LINE, NEWSLETTER_MANAGE_URL } from "./emails-copy";

const KINDS: { key: EmailPreference; label: string }[] = [
  { key: "messages", label: "Messages" },
  { key: "event_reminders", label: "Event reminders" },
];

function SwitchRow({ label, on, busy, onToggle }: { label: string; on: boolean; busy: boolean; onToggle: () => void }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-4">
      <span className="text-sm">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        aria-busy={busy}
        onClick={onToggle}
        className={cn(
          "inline-flex h-10 shrink-0 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          busy && "opacity-60",
        )}
      >
        {/* The visible track is 24px; the button around it is the 40px touch target. */}
        <span
          className={cn(
            "relative inline-flex h-6 w-11 items-center rounded-full border border-blue-600 transition-colors",
            on ? "bg-blue-600" : "bg-background",
          )}
        >
          <span
            className={cn(
              "inline-block h-4 w-4 rounded-full transition-transform",
              on ? "translate-x-6 bg-white" : "translate-x-1 bg-blue-600",
            )}
          />
        </span>
      </button>
    </div>
  );
}

interface MutedRow {
  conversationId: string;
  title: string;
}

export function EmailsSection({ userId }: { userId: string }) {
  const [stopped, setStopped] = useState<EmailPreference[] | null>(null);
  const [muted, setMuted] = useState<MutedRow[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // A kind whose save is in flight ignores further taps, so two saves of one kind never race.
  const [pending, setPending] = useState<EmailPreference[]>([]);

  useEffect(() => {
    let cancelled = false;
    getStoppedEmailKinds(userId)
      .then((rows) => !cancelled && setStopped(rows))
      .catch(() => !cancelled && setLoadFailed(true));
    (async () => {
      try {
        const rows = await getMutedChats(userId);
        let titles = new Map<string, string>();
        if (rows.length > 0) {
          try {
            titles = new Map((await getMyChats()).map((c) => [c.conversationId, chatTitle(c)]));
          } catch {
            // Titles are a nicety: an unmute button with a generic name still works.
          }
        }
        if (!cancelled) {
          setMuted(rows.map((r) => ({ conversationId: r.conversationId, title: titles.get(r.conversationId) ?? "A chat" })));
        }
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, attempt]);

  const retry = () => {
    setLoadFailed(false);
    setAttempt((n) => n + 1);
  };

  const toggle = async (key: EmailPreference) => {
    if (pending.includes(key)) return;
    const isOn = !(stopped ?? []).includes(key);
    // Only this kind moves, now and on rollback, so a failed save never undoes another kind's change.
    const flip = (off: boolean) => setStopped((s) => (off ? [...(s ?? []).filter((k) => k !== key), key] : (s ?? []).filter((k) => k !== key)));
    setPending((p) => [...p, key]);
    flip(isOn);
    try {
      await setEmailPreference(key, !isOn);
    } catch {
      flip(!isOn);
      toast.error("Could not save that. Try again.");
    } finally {
      setPending((p) => p.filter((k) => k !== key));
    }
  };

  const unmute = async (conversationId: string) => {
    const row = (muted ?? []).find((m) => m.conversationId === conversationId);
    setMuted((list) => (list ?? []).filter((m) => m.conversationId !== conversationId));
    try {
      await unmuteChat(userId, conversationId);
    } catch {
      // Put back only this chat: another unmute may have finished meanwhile (a snapshot would bring it back).
      if (row) setMuted((list) => (list?.some((m) => m.conversationId === conversationId) ? list : [...(list ?? []), row]));
      toast.error("Could not unmute that chat. Try again.");
    }
  };

  return (
    <section id="emails" className="mt-12 pt-8 border-t border-border scroll-mt-20" aria-labelledby="emails-heading">
      <h2 id="emails-heading" className="text-sm font-medium mb-3 text-muted-foreground">Emails</h2>
      {loadFailed && (
        <div className="mb-2 flex min-h-10 items-center justify-between gap-4">
          <p role="status" className="text-sm text-destructive">Could not load your email settings.</p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Try again
          </Button>
        </div>
      )}
      <div className="space-y-1">
        {stopped &&
          KINDS.map(({ key, label }) => (
            <SwitchRow
              key={key}
              label={label}
              on={!stopped.includes(key)}
              busy={pending.includes(key)}
              onToggle={() => toggle(key)}
            />
          ))}
        <div className="flex min-h-10 items-center justify-between gap-4">
          <span className="text-sm">Newsletter</span>
          <a
            href={NEWSLETTER_MANAGE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-10 items-center text-sm text-blue-600 hover:underline"
          >
            Manage newsletter
          </a>
        </div>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{ALWAYS_SENT_LINE}</p>

      <h3 className="mt-6 text-sm font-medium mb-2 text-muted-foreground">Muted chats</h3>
      {muted && muted.length === 0 && (
        <p className="text-sm text-muted-foreground">No muted chats. Mute a chat from its menu.</p>
      )}
      <ul className="space-y-1">
        {(muted ?? []).map((m) => (
          <li key={m.conversationId} className="flex min-h-10 items-center justify-between gap-4">
            <span className="text-sm truncate">{m.title}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => unmute(m.conversationId)}>
              Unmute
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
