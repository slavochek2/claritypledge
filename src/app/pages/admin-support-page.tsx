/**
 * @file admin-support-page.tsx
 * @description P1555: the team's view of support chats at /admin/support. The gate is in the database
 * (admin_support_chats and admin_support_chat call assert_admin()); anyone else gets the not-found page.
 * The list holds no message text. Opening a chat is recorded by the same call that returns it, so it is
 * opened by a tap, or by the link in an "Ask the team" email (?member=), never ahead of time.
 */
import { t } from '@lingui/core/macro';
import { uiLocale } from '@/i18n/format';
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { Skeleton } from '@/components/ui/skeleton';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth';
import { Button } from '@/components/ui/button';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { SupportMessageRow } from '@/app/components/support/support-messages';
import { listAdminSupportChats, openAdminSupportChat, type AdminSupportChat, type SupportMessage } from '@/app/data/support';
import { NotFoundPage } from '@/app/pages/not-found-page';
import { analytics } from '@/lib/mixpanel';

const when = (iso: string) => new Date(iso).toLocaleString(uiLocale('device'), { dateStyle: 'medium', timeStyle: 'short' });

function OpenChat({ ownerId, name }: { ownerId: string; name: string }) {
  const [messages, setMessages] = useState<SupportMessage[] | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void openAdminSupportChat(ownerId).then((m) => { if (live) setMessages(m); });
    return () => { live = false; };
  }, [ownerId]);
  return (
    <>
      <Button asChild variant="outline" className="min-h-10"><Link to="/admin/support"><Trans>All support chats</Trans></Link></Button>
      <h1 className="mt-4 break-words text-2xl font-bold">{name}</h1>
      <p className="mb-6 text-sm text-muted-foreground"><Trans>Opening this chat was recorded.</Trans></p>
      {messages === undefined && <Skeleton className="h-24 w-full" />}
      {messages === null && <p role="alert"><Trans>This chat could not be opened.</Trans></p>}
      {messages?.length === 0 && <p><Trans>Nothing written here.</Trans></p>}
      <ol className="-mx-4">{messages?.map((m) => <SupportMessageRow key={m.id} message={m} author={{ name }} />)}</ol>
    </>
  );
}

function ChatList({ chats }: { chats: AdminSupportChat[] }) {
  useLanguage();
  return (
    <>
      <h1 className="mb-6 text-2xl font-bold"><Trans>Support chats</Trans></h1>
      {chats.length === 0 && <p><Trans>Nobody has written yet.</Trans></p>}
      <ul className="divide-y border-y">
        {chats.map((c) => (
          <li key={c.ownerId}>
            <Link to={`/admin/support?member=${c.ownerId}`} className="flex min-h-14 flex-col justify-center rounded px-2 py-2 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="break-words font-medium">{c.name}</span>
              <span className="text-sm text-muted-foreground">
                <Trans>{c.questions} asked, {c.unanswered} not answered, {c.askedTeam} sent to the team. Last: {when(c.lastAt)}</Trans>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export function AdminSupportPage() {
  useLanguage();
  const { user, isLoading } = useAuth();
  const [params] = useSearchParams();
  const [chats, setChats] = useState<AdminSupportChat[] | null | undefined>(undefined);
  useEffect(() => { analytics.stopSessionRecording(); }, []);
  useEffect(() => {
    if (!user) return;
    let live = true;
    void listAdminSupportChats().then((c) => { if (live) setChats(c); });
    return () => { live = false; };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- read again only when the signed-in person changes

  if (isLoading || (user && chats === undefined)) return <ClarityPageLoader />;
  if (!user || !chats) return <NotFoundPage />;
  const member = params.get('member');
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8">
      {member
        ? <OpenChat key={member} ownerId={member} name={chats.find((c) => c.ownerId === member)?.name ?? t`This member`} />
        : <ChatList chats={chats} />}
    </main>
  );
}
