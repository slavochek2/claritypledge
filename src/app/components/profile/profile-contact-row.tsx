/**
 * @file profile-contact-row.tsx
 * @description P1556/P1751: the handle, and either "My code" (owner) or "Message" (any non-blocked human member).
 */
import { useLanguage } from "@/i18n/use-language";
import { copyOf } from "@/i18n/copy";
import { t } from "@lingui/core/macro";
import { useContext, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Copy, QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/auth";
import {
  canMessageByHandle,
  canMessageProfile,
  startDmByHandle,
} from "@/app/data/contact-code-service";
import { startDm } from "@/app/data/chat-service";
import { requestComposerFocus } from "@/app/pages/chat/chat-hooks";
import { ensureChatListed } from "@/app/pages/chat/ensure-chat-listed";
import { ChatContext } from "@/app/pages/chat/chat-state";
import { chatErrorText, chatPath } from "@/app/pages/chat/chat-view-model";
import { ContactCodeSheet } from "@/app/components/chat/contact-code-sheet";

// [FOUNDER DECISION: copy]
const COPY = copyOf(() => ({
  handleCopied: t`Handle copied`,
  handleCopyFailed: t`Could not copy the handle.`,
  myCode: t`My code`,
  message: t`Message`,
  messageFailed: t`Could not start this chat. Try again.`,
  openFailed: t`Could not open this chat. Try again.`,
}));

export function ProfileContactRow({
  profileId,
  slug,
  isOwner,
}: {
  profileId: string;
  slug: string | null;
  isOwner: boolean;
}) {
  useLanguage();
  const { session } = useAuth();
  const navigate = useNavigate();
  const chat = useContext(ChatContext);
  const viewerId = session?.user?.id ?? null;
  const trimmedSlug = slug?.trim() ?? "";
  const [canMessage, setCanMessage] = useState(false);
  const [codeOpen, setCodeOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    setCanMessage(false);
    if (isOwner || !viewerId) return;
    let live = true;
    const check = trimmedSlug
      ? canMessageByHandle(trimmedSlug, profileId)
      : canMessageProfile(profileId);
    check.then(
      (ok) => live && setCanMessage(ok),
      () => live && setCanMessage(false),
    );
    return () => {
      live = false;
    };
  }, [profileId, trimmedSlug, isOwner, viewerId]);

  const copyHandle = async () => {
    try {
      await navigator.clipboard.writeText(`@${slug}`);
      toast.success(COPY.handleCopied);
    } catch {
      toast.error(COPY.handleCopyFailed);
    }
  };

  const message = async () => {
    setStarting(true);
    try {
      const id = trimmedSlug
        ? await startDmByHandle(trimmedSlug, profileId)
        : await startDm(profileId);
      if (!alive.current) return;
      // P1803: put the new chat in the list first, or its page reads "not available" until the next poll.
      const listed = await ensureChatListed(chat, id);
      if (!alive.current) return;
      if (listed === "failed") {
        toast.error(COPY.openFailed);
        return;
      }
      requestComposerFocus(id);
      navigate(chatPath(id));
    } catch (e) {
      if (!alive.current) return;
      toast.error(chatErrorText(e, COPY.messageFailed));
    } finally {
      if (alive.current) setStarting(false);
    }
  };

  return (
    <div className="mt-1 flex flex-wrap items-center gap-2">
      {slug && (
        <button
          type="button"
          data-testid="profile-handle"
          onClick={() => void copyHandle()}
          className="inline-flex min-h-11 min-w-0 max-w-full items-center gap-1.5 rounded px-1 text-left text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {/* P1938: a long handle wraps; the copy icon never shrinks away. */}
          <span className="min-w-0 [overflow-wrap:anywhere]">@{slug}</span>
          <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </button>
      )}
      {isOwner && (
        <>
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => setCodeOpen(true)}
          >
            <QrCode className="mr-2 h-4 w-4" aria-hidden="true" />
            {COPY.myCode}
          </Button>
          <ContactCodeSheet open={codeOpen} onOpenChange={setCodeOpen} />
        </>
      )}
      {!isOwner && canMessage && (
        <Button
          data-testid="profile-message"
          className="min-h-11"
          disabled={starting}
          onClick={() => void message()}
        >
          {COPY.message}
        </Button>
      )}
    </div>
  );
}
