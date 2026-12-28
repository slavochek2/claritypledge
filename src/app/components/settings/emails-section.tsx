/**
 * @file emails-section.tsx
 * @description P1815: the "Notifications" section of Settings. A switch per notification kind, the
 * newsletter switch (only for Ghost members), and the chats this person muted. Mail a person cannot stop is not listed here.
 */
import { useLanguage } from "@/i18n/use-language";
import { copyOf } from "@/i18n/copy";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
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
import type { ChatSummary } from "@/app/data/chat-mappers";
import { chatTitle } from "@/app/pages/chat/chat-view-model";

const KINDS: { key: EmailPreference; label: string; hint: string }[] = copyOf(() => ([
  { key: "messages", label: t`New messages`, hint: t`When someone writes to you in a chat, or you miss their call.` },
  { key: "event_reminders", label: t`Your events`, hint: t`Reminders before events you are going to. Changes and cancellations always arrive.` },
]));


interface MutedRow {
  conversationId: string;
  /** The chat, not its title: a title can be the app's own words, made while the list is drawn. Undefined when not found. */
  chat: ChatSummary | undefined;
}

export function EmailsSection({ userId }: { userId: string }) {
  useLanguage();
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
        let chats = new Map<string, ChatSummary>();
        if (rows.length > 0) {
          try {
            chats = new Map((await getMyChats()).map((c) => [c.conversationId, c]));
          } catch {
            // Titles are a nicety: an unmute button with a generic name still works.
          }
        }
        if (!cancelled) {
          setMuted(rows.map((r) => ({ conversationId: r.conversationId, chat: chats.get(r.conversationId) })));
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
      toast.error(t`Could not save that. Try again.`);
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
      toast.error(t`Could not save that. Try again.`);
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
      toast.error(t`Could not unmute that chat. Try again.`);
    }
  };

  return (
    <section id="emails" className="mt-12 pt-8 border-t border-border scroll-mt-20" aria-labelledby="emails-heading">
      <h2 id="emails-heading" className="text-sm font-medium mb-3 text-muted-foreground"><Trans>Email notifications</Trans></h2>
      {loadFailed && (
        <div className="mb-2 flex min-h-10 items-center justify-between gap-4">
          <p role="status" className="text-sm text-destructive"><Trans>Could not load all of your notification settings.</Trans></p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            <Trans>Try again</Trans>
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
            label={t`Newsletter`}
            hint={t`Articles from the ClarityPledge blog.`}
            on={newsletter.subscribed}
            busy={newsletterBusy}
            onToggle={toggleNewsletter}
          />
        )}
      </div>

      {/* Shown only when there is something to undo: an empty list explained nothing (founder 2026-12-09). */}
      {muted && muted.length > 0 && (
        <>
          <h3 className="mt-6 text-sm font-medium mb-2 text-muted-foreground"><Trans>Muted chats</Trans></h3>
          <ul className="space-y-1">
            {muted.map((m) => (
              <li key={m.conversationId} className="flex min-h-10 items-center justify-between gap-4">
                <span className="text-sm truncate">{m.chat ? chatTitle(m.chat) : t`A chat`}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => unmute(m.conversationId)}>
                  <Trans>Unmute</Trans>
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
