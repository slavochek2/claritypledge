/**
 * @file emails-section.tsx
 * @description P1815: the "Notifications" section of Settings. A switch per notification kind, the
 * newsletter switch (only for Ghost members), and the chats this person muted. Mail a person cannot stop is not listed here.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SwitchRow } from "@/components/ui/switch-row";
import {
  getMutedChats,
  getNewsletterStatus,
  setNewsletterSubscribed,
  type NewsletterStatus,
  getStoppedEmailKinds,
  setEmailPreference,
  unmuteChat,
  type EmailPreference,
} from "@/app/data/email-preferences-service";
import { getMyChats } from "@/app/data/chat-service";
import { chatTitle } from "@/app/pages/chat/chat-view-model";

const KINDS: { key: EmailPreference; label: string; hint: string }[] = [
  { key: "messages", label: "New messages", hint: "When someone writes to you in a chat." },
  { key: "event_reminders", label: "Your events", hint: "Reminders before events you are going to. Changes and cancellations always arrive." },
];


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
  // null while loading or when Ghost could not be reached: the row is simply not shown.
  const [newsletter, setNewsletter] = useState<NewsletterStatus | null>(null);
  const [newsletterBusy, setNewsletterBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getStoppedEmailKinds(userId)
      .then((rows) => !cancelled && setStopped(rows))
      .catch(() => !cancelled && setLoadFailed(true));
    setNewsletter(null);
    getNewsletterStatus()
      .then((st) => !cancelled && setNewsletter(st))
      .catch(() => {
        // Ghost unreachable: no switch with an unknown state, but say so and offer Try again, so a member
        // does not read a missing row as "unsubscribed".
        if (!cancelled) {
          setNewsletter(null);
          setLoadFailed(true);
        }
      });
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

  const toggleNewsletter = async () => {
    if (newsletterBusy || !newsletter?.member) return;
    const next = !newsletter.subscribed;
    setNewsletterBusy(true);
    setNewsletter({ member: true, subscribed: next });
    try {
      setNewsletter(await setNewsletterSubscribed(next));
    } catch {
      setNewsletter({ member: true, subscribed: !next });
      toast.error("Could not save that. Try again.");
    } finally {
      setNewsletterBusy(false);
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
      <h2 id="emails-heading" className="text-sm font-medium mb-3 text-muted-foreground">Email notifications</h2>
      {loadFailed && (
        <div className="mb-2 flex min-h-10 items-center justify-between gap-4">
          <p role="status" className="text-sm text-destructive">Could not load all of your notification settings.</p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Try again
          </Button>
        </div>
      )}
      <div className="space-y-3">
        {stopped &&
          KINDS.map(({ key, label, hint }) => (
            <SwitchRow
              key={key}
              label={label}
              hint={hint}
              on={!stopped.includes(key)}
              busy={pending.includes(key)}
              onToggle={() => toggle(key)}
            />
          ))}
        {newsletter?.member && (
          <SwitchRow
            label="Newsletter"
            hint="Articles from the ClarityPledge blog."
            on={newsletter.subscribed}
            busy={newsletterBusy}
            onToggle={toggleNewsletter}
          />
        )}
      </div>

      {/* Shown only when there is something to undo: an empty list explained nothing (founder 2026-12-09). */}
      {muted && muted.length > 0 && (
        <>
          <h3 className="mt-6 text-sm font-medium mb-2 text-muted-foreground">Muted chats</h3>
          <ul className="space-y-1">
            {muted.map((m) => (
              <li key={m.conversationId} className="flex min-h-10 items-center justify-between gap-4">
                <span className="text-sm truncate">{m.title}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => unmute(m.conversationId)}>
                  Unmute
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
