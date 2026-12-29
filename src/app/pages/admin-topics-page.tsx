/**
 * @file admin-topics-page.tsx
 * @description P1347: founder-only /admin/topics — publish topics for voting and read the room.
 *
 * Job: "decide next week's topic." Topics are listed by the score the founder chooses
 * on (mean rating × share who gave 3+), with raters beside every number. Publishing a
 * topic is a toggle, adding one is a form with exactly the four fields allowed out of
 * the private backlog (P1166). Suggestions sit below, newest first.
 *
 * The gate is server-side (every RPC calls assert_admin()). Any load error renders the
 * ordinary not-found page, same as /admin/users (P1381).
 */
import { uiLocale } from '@/i18n/format';
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { plural, t } from '@lingui/core/macro';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/auth';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { Button } from '@/components/ui/button';
import { NotFoundPage } from '@/app/pages/not-found-page';
import { analytics } from '@/lib/mixpanel';
import { safeLinkHref } from '@/app/prototypes/events/location-utils';
import { getThumbnailUrl } from '@/lib/video';
import { profilePath } from '@/lib/profile-path';
import {
  getAdminTopics,
  getAdminTopicSuggestions,
  saveAdminTopic,
  setAdminTopicPublished,
  type AdminTopic,
  type AdminTopicSuggestion,
} from '@/app/data/topic-voting';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'denied' }
  | { kind: 'ready'; topics: AdminTopic[]; suggestions: AdminTopicSuggestion[] };

interface Draft {
  id: string | null;
  title: string;
  why: string;
  videoUrl: string;
  thinkerName: string;
  sortOrder: number;
}

const EMPTY_DRAFT: Draft = { id: null, title: '', why: '', videoUrl: '', thinkerName: '', sortOrder: 0 };

export function AdminTopicsPage() {
  useLanguage();
  const { user, isLoading: authLoading } = useAuth();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    analytics.stopSessionRecording();
  }, []);

  const load = useCallback(async () => {
    const [topics, suggestions] = await Promise.all([getAdminTopics(), getAdminTopicSuggestions()]);
    setState(topics && suggestions ? { kind: 'ready', topics, suggestions } : { kind: 'denied' });
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setState({ kind: 'denied' });
      return;
    }
    load();
  }, [authLoading, user, load]);

  if (state.kind === 'loading') return <ClarityPageLoader />;
  if (state.kind === 'denied') return <NotFoundPage />;

  const togglePublished = async (topic: AdminTopic) => {
    setError(null);
    if (!(await setAdminTopicPublished(topic.id, !topic.isPublished))) setError(t`Could not change publish state.`);
    await load();
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setError(null);
    if (draft.videoUrl.trim() && !getThumbnailUrl(draft.videoUrl)) {
      setError(t`Video link must be a YouTube link starting with https://`);
      return;
    }
    const id = await saveAdminTopic(draft);
    if (!id) {
      setError(t`Could not save. Check every field is filled and short enough.`);
      return;
    }
    setDraft(null);
    await load();
  };

  const published = state.topics.filter((topic) => topic.isPublished).length;

  const authorLine = (author: string | null) => (author != null ? t`Added by ${author}` : t`Added by an attendee`);
  const ratingLine = (topic: AdminTopic) => {
    const score = topic.score.toFixed(2);
    const average = `${topic.ratingAvg?.toFixed(1)}`;
    const keen = Math.round((topic.keenShare ?? 0) * 100);
    return t`Score ${score} · avg ${average} · ${keen}% gave 3+ · ${plural(topic.ratingCount, { one: '# device', other: '# devices' })}`;
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6">
      <h1 className="text-2xl font-semibold text-foreground"><Trans>Topics</Trans></h1>
      <p className="mt-1 text-sm text-muted-foreground">
        <Trans>{published} open for rating · score = average × share who gave 3+ ·{' '}
        <Link to="/topics" className="text-blue-700 underline underline-offset-2">
          see the public page
        </Link></Trans>
      </p>

      {error && (
        <p className="mt-3 text-sm text-red-600" role="alert">
          {error}
        </p>
      )}

      <div className="mt-4">
        {draft ? (
          <TopicForm draft={draft} onChange={setDraft} onSubmit={save} onCancel={() => setDraft(null)} />
        ) : (
          <Button type="button" className="min-h-11" onClick={() => setDraft(EMPTY_DRAFT)}>
            <Trans>Add a topic</Trans>
          </Button>
        )}
      </div>

      <ul className="mt-6 flex flex-col divide-y divide-border rounded-xl border border-border" data-testid="admin-topic-list">
        {state.topics.length === 0 && <li className="p-4 text-sm text-muted-foreground"><Trans>No topics yet.</Trans></li>}
        {state.topics.map((topic) => (
          <li key={topic.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-foreground">{topic.title}</p>
              <p className="text-sm text-muted-foreground">
                {topic.source === 'community' ? authorLine(topic.authorName) : t`Host topic`}
                {topic.thinkerName && ` · ${topic.thinkerName}`}
                {topic.why && ` · ${topic.why}`}
              </p>
              <p className="mt-1 text-sm text-foreground">
                {topic.ratingCount === 0 ? t`No ratings yet` : ratingLine(topic)}
                {topic.suggestionCount > 0 && t` · ${plural(topic.suggestionCount, { one: '# suggestions', other: '# suggestions' })}`}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button
                type="button"
                variant="outline"
                className="min-h-10"
                onClick={() =>
                  setDraft({ id: topic.id, title: topic.title, why: topic.why ?? '', videoUrl: topic.videoUrl ?? '', thinkerName: topic.thinkerName ?? '', sortOrder: topic.sortOrder })
                }
              >
                <Trans>Edit</Trans>
              </Button>
              <Button
                type="button"
                variant={topic.isPublished ? 'outline' : 'default'}
                className="min-h-10"
                onClick={() => togglePublished(topic)}
              >
                {topic.isPublished ? <Trans>Unpublish</Trans> : <Trans>Publish</Trans>}
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <h2 className="mt-10 text-xl font-semibold text-foreground"><Trans>Suggestions</Trans></h2>
      <ul className="mt-3 flex flex-col divide-y divide-border rounded-xl border border-border">
        {state.suggestions.length === 0 && <li className="p-4 text-sm text-muted-foreground"><Trans>No suggestions yet.</Trans></li>}
        {state.suggestions.map((s) => {
          const href = s.link ? safeLinkHref(s.link) : undefined;
          return (
            <li key={s.id} className="p-4">
              <p className="text-xs text-muted-foreground">
                {s.topicTitle ? t`On “${s.topicTitle}”` : t`New topic or thinker`} ·{' '}
                {s.authorSlug ? (
                  <Link to={profilePath(s.authorSlug)} className="underline underline-offset-2">
                    {s.authorName ?? s.authorSlug}
                  </Link>
                ) : (
                  s.authorName ?? t`Unknown`
                )}
                {s.email && ` · ${s.email}`} · {new Date(s.createdAt).toLocaleDateString(uiLocale('device'))}
              </p>
              {/* User text rendered as text, never HTML. */}
              <p className="mt-1 whitespace-pre-wrap text-base text-foreground">{s.body}</p>
              {href && (
                <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="mt-1 block break-all text-sm text-blue-700 underline">
                  {s.link}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function TopicForm({
  draft,
  onChange,
  onSubmit,
  onCancel,
}: {
  draft: Draft;
  onChange: (d: Draft) => void;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
}) {
  useLanguage();
  const field = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-base';
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <p className="text-sm text-muted-foreground">
        <Trans>Only the topic title is shown on /topics. The other fields are for you (optional).</Trans>
      </p>
      <label className="text-sm font-medium">
        <Trans>Topic</Trans>
        <input className={field} maxLength={140} required value={draft.title} onChange={(e) => onChange({ ...draft, title: e.target.value })} />
      </label>
      <label className="text-sm font-medium">
        <Trans>Why it's contested (one line) (optional)</Trans>
        <input className={field} maxLength={240} value={draft.why} onChange={(e) => onChange({ ...draft, why: e.target.value })} />
      </label>
      <label className="text-sm font-medium">
        <Trans>Thinker (optional)</Trans>
        <input className={field} maxLength={80} value={draft.thinkerName} onChange={(e) => onChange({ ...draft, thinkerName: e.target.value })} />
      </label>
      <label className="text-sm font-medium">
        <Trans>Video link (YouTube) (optional)</Trans>
        <input className={field} type="url" maxLength={500} value={draft.videoUrl} onChange={(e) => onChange({ ...draft, videoUrl: e.target.value })} />
      </label>
      <label className="text-sm font-medium">
        <Trans>Order on the page (lower first)</Trans>
        <input
          className={field}
          type="number"
          value={draft.sortOrder}
          onChange={(e) => onChange({ ...draft, sortOrder: Number(e.target.value) || 0 })}
        />
      </label>
      <div className="flex gap-2">
        <Button type="submit" className="min-h-11">
          {draft.id ? t`Save` : t`Add`}
        </Button>
        <Button type="button" variant="outline" className="min-h-11" onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </form>
  );
}
