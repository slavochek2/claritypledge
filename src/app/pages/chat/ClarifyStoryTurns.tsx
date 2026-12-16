/**
 * @file ClarifyStoryTurns.tsx
 * @description P1632: the story side of a Clarify thread: the story card (the story list card's frame), its Publish, and the tick list. A link is the product's
 * expander with the product's quoted card inside, read when it is opened.
 */
import { useRef, useState, type ReactNode } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/auth';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { Textarea } from '@/components/ui/textarea';
import { ThreadLineGroup, ThreadLineItem } from '@/app/components/shared';
import { ConfirmDialog as PublishDialog } from '@/app/components/shared/confirm-dialog';
import { CardExpander } from '@/app/components/shared/presentational/card-footer';
import { QuotedStory } from '@/app/components/social/point-card-with-links';
import { CANVAS_QUIET_ACTION } from '@/app/components/canvas/canvas-pill-styles';
import { TagPills } from '@/app/components/shared/tag-pills';
import { loadAttachment, type Shareable } from '@/app/data/chat-ui-helpers';
import { deleteClarifyDraft, type ClarifyDraft } from '@/app/data/clarify-service';
import { editClarifyStory, publishClarifyStory, tickClarifyLines } from '@/app/data/clarify-story-service';
import { cn, extractHashtags, stripHashtags } from '@/lib/utils';
import { AttachmentCard } from './AttachmentCard';
import { ConfirmDialog } from './ChatDialogs';
import { ClarifyVisibilityControl } from './ClarifyVisibilityControl';
import { ClarifyStoryFooter } from './ClarifyStoryFooter';
import { runClarifyDraft, runOffer } from './clarify-run';
import { emitPointStoriesChanged } from '@/app/data/point-stories-events';
import { storyToChat } from './clarify-story-chat';
import { clarifyStoryAuthor } from './clarify-story-author';
import { trackDraftDeleted, trackDraftPublished, trackStoryCreated, trackTicked } from './clarify-analytics';
import {
  CLARIFY_BUSY_TOAST, CLARIFY_FAILED_TOAST, DELETE_DESCRIPTION, DELETE_FAILED_TEXT, DELETE_TITLE, DRAFT_MY_STORY_LABEL, DRAFT_PILL, EARLIER_LABEL, EMPTY_STORY_TEXT, EXISTING_STORY_TEXT,
  GO_BACK_LABEL, LOAD_FAILED_TEXT, MAX_DRAFT_TAGS, NONE_OF_THESE_LABEL, CARD_GONE_TEXT, PARTNER_GONE_TEXT, PUBLISH_LABEL, PUBLISH_MIRROR_LABEL, PUBLISH_PUBLISHED_TEXT, PUBLISH_VISIBILITY_CHANGED_TOAST, STORY_CHANGED_TOAST, STORY_DELETED_TEXT,
  STORY_SAVE_FAILED_TEXT, STORY_TAGS_ONLY_TEXT, STORY_TEXT_MAX, STORY_WARNING_BODY, STORY_WARNING_TITLE, TOO_MANY_TAGS_TEXT, TWO_LABELS_TEXT,
} from './clarify-copy';

const OUTLINE = 'h-11 min-h-11 border-blue-600 text-blue-600 hover:bg-blue-50 hover:text-blue-700';
const ICON = `${CANVAS_QUIET_ACTION} h-auto min-h-11 w-11 px-0`;
const NOTE = 'break-words text-sm text-muted-foreground';

/** The point card's linked story, read when the expander is opened. (A story's linked point opens through the list story card's own parts: ClarifyStoryFooter.) */
function LinkedInside({ item }: { item: Shareable }) {
  if (item.kind === 'story' && item.story) {
    const s = item.story;
    return (
      <QuotedStory
        story={{ id: s.id, text: s.content, authorId: s.authorId, createdAt: s.createdAt, visibility: s.visibility, linkedPointIds: [], understoodCount: 0 }}
        getStoryAuthor={() => ({ id: s.authorId, name: s.authorName, slug: s.authorSlug })}
        onClick={() => undefined} openViaDetails noDetails
      />
    );
  }
  return null;
}

/** A point draft's linked story, under its "1 story" expander. */
export function LinkedHalf({ id, userId, startOpen = false }: { id: string; userId: string; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [item, setItem] = useState<Shareable | null>(null);
  const toggle = () => {
    setOpen(!open);
    if (open || item) return;
    loadAttachment('story', id, userId).then(setItem, () => { setOpen(false); toast.error(LOAD_FAILED_TEXT); });
  };
  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <div><CardExpander label="1 story" expanded={open} onToggle={toggle} testId="clarify-linked-expander" /></div>
      {open && item && (
        <div inert className="pointer-events-none min-w-0" data-testid="clarify-linked-inside">
          <ThreadLineGroup><ThreadLineItem isLast><LinkedInside item={item} /></ThreadLineItem></ThreadLineGroup>
        </div>
      )}
    </div>
  );
}

/** "You already have a story on this point": that story, shown. */
export function ExistingStory({ storyId, userId }: { storyId: string | null; userId: string }) {
  return (
    <div className="space-y-2" data-testid="clarify-existing-story">
      <p className="break-words text-sm text-foreground">{EXISTING_STORY_TEXT}</p>
      {storyId && <AttachmentCard kind="story" id={storyId} viewerId={userId} />}
    </div>
  );
}

function StoryEditor({ draft, onClose, onSaved }: { draft: ClarifyDraft; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState(draft.storyText ?? '');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    const next = text.trim();
    const tags = extractHashtags(next);
    const wrong = !next ? EMPTY_STORY_TEXT : !stripHashtags(next, tags).trim() ? STORY_TAGS_ONLY_TEXT : tags.length > MAX_DRAFT_TAGS ? TOO_MANY_TAGS_TEXT : null;
    if (wrong) { setProblem(wrong); return; }
    if (next === (draft.storyText ?? '').trim()) { onClose(); return; }
    setSaving(true);
    setProblem(null);
    try {
      const r = await editClarifyStory(draft.id, next);
      if (r.status === 'ok') { onSaved(); onClose(); return; }
    } catch { /* said below; the editor keeps what was typed */ }
    setSaving(false);
    setProblem(STORY_SAVE_FAILED_TEXT);
  };
  return (
    <div className="flex flex-col gap-2 pt-1" data-testid="clarify-story-editor">
      <Textarea
        value={text} onChange={(e) => { setText(e.target.value); setProblem(null); }} maxLength={STORY_TEXT_MAX} rows={5} autoFocus readOnly={saving} aria-label="Draft text"
        onKeyDown={(e) => { if (e.key === 'Escape' && !saving) { e.preventDefault(); e.stopPropagation(); onClose(); } }}
        className="min-h-24 resize-y text-base" data-testid="clarify-story-editor-text"
      />
      {problem && <p role="alert" className="break-words text-sm text-red-800 dark:text-red-300">{problem}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {/* the button rules, as the point's editor: backing out is a ghost, the step forward is filled blue */}
        <Button type="button" variant="ghost" className="h-11 min-h-11" disabled={saving} onClick={onClose}>Cancel</Button>
        <Button type="button" className="h-11 min-h-11" disabled={saving} onClick={() => void save()} data-testid="clarify-story-editor-save">Save</Button>
      </div>
    </div>
  );
}

/** What a card says about itself under its text. */
function StoryNotes({ draft }: { draft: ClarifyDraft }) {
  const gone = draft.storyPublished === true && !draft.publishedStoryId;
  return (
    <>
      {draft.partnerGone && !draft.storyPublished && <p className={NOTE} data-testid="clarify-partner-gone">{PARTNER_GONE_TEXT}</p>}
      {gone && <p className={NOTE} data-testid="clarify-story-deleted">{STORY_DELETED_TEXT}</p>}
    </>
  );
}

/** The story's words without its tags, then the tags as pills. */
function StoryWords({ draft }: { draft: ClarifyDraft }) {
  const tags = draft.storyTags ?? [];
  return (
    <>
      <p className="min-w-0 whitespace-pre-wrap break-words text-base text-foreground" data-testid="clarify-story-text">{stripHashtags(draft.storyText ?? '', tags)}</p>
      {tags.length > 0 && <TagPills tags={tags} context="live" className="mt-1" />}
    </>
  );
}

/** `toChat`: the story goes to (or sits under) a chat card; its visibility then reads "This chat" (decision 33). */
export function ClarifyStoryCard({ draft, userId, onChanged, toChat = false, laterPointId }: { draft: ClarifyDraft; userId: string; onChanged: () => void; toChat?: boolean; laterPointId?: string }) {
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const published = draft.storyPublished === true;
  const footerPointId = draft.linkPointId ?? laterPointId;
  const earlier = !published && draft.isLatest === false;
  const author = clarifyStoryAuthor(user, userId);
  const { name } = author;
  // the story's own actions, in its header where the list story card keeps its owner controls: opening the point never moves them
  const actions: ReactNode = !published && !editing && (
    <div className="-mr-2 -mt-2 flex shrink-0 items-center">
      {!earlier && <Button type="button" variant="ghost" className={ICON} aria-label="Edit story" onClick={() => setEditing(true)} data-testid={`clarify-edit-${draft.id}`}><Pencil className="h-4 w-4" aria-hidden /></Button>}
      <Button type="button" variant="ghost" className={ICON} aria-label="Delete story" onClick={() => setDeleting(true)} data-testid={`clarify-delete-${draft.id}`}><Trash2 className="h-4 w-4" aria-hidden /></Button>
    </div>
  );
  const remove = async () => {
    try {
      const r = await deleteClarifyDraft(draft.id);
      if (r.status === 'refused') { toast.error(DELETE_FAILED_TEXT); return; }
      trackDraftDeleted('story');
      runOffer(r.offer);
      onChanged();
    } catch {
      toast.error(DELETE_FAILED_TEXT);
    }
  };
  return (
    <>
      {draft.twoLabels && !published && <p className={NOTE} data-testid="clarify-two-labels">{TWO_LABELS_TEXT}</p>}
      <article aria-label="Story draft" data-testid={`clarify-draft-${draft.id}`} data-card="story" data-earlier={earlier || undefined} className="min-w-0 rounded-lg border border-l-4 border-border border-l-slate-300 bg-card shadow-sm">
        <div className="flex items-start gap-3 p-4">
          <GravatarAvatar name={name} photoUrl={author.avatarUrl} avatarColor={author.avatarColor} size="sm" isPledger={author.hasPledged} />
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex items-start justify-between gap-2" data-testid={`clarify-story-header-${draft.id}`}>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{name}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{published ? PUBLISH_PUBLISHED_TEXT : DRAFT_PILL}</span>
                  <ClarifyVisibilityControl draft={draft} earlier={earlier} sourceName="" onChanged={onChanged} chat={toChat} />
                </div>
              </div>
              {actions}
            </div>
            {!editing && <StoryWords draft={draft} />}
            {!editing && <StoryNotes draft={draft} />}
          </div>
        </div>
        {/* the editor takes the card's full width, as the point's does: under the avatar it is a 190 px column at 320; the notes follow it */}
        {editing && <div className="px-4 pb-4"><StoryEditor draft={draft} onClose={() => setEditing(false)} onSaved={onChanged} /><StoryNotes draft={draft} /></div>}
        {footerPointId && (
          <ClarifyStoryFooter pointId={footerPointId} userId={userId} author={author} />
        )}
        {earlier && <p className="px-4 pb-2 text-right text-sm text-muted-foreground" data-testid="clarify-earlier">{EARLIER_LABEL}</p>}
      </article>
      {deleting && <ConfirmDialog title={DELETE_TITLE} description={DELETE_DESCRIPTION} confirmLabel="Delete" onConfirm={remove} onClose={() => setDeleting(false)} />}
    </>
  );
}

const REFUSED_TOAST: Record<string, string> = { card_gone: CARD_GONE_TEXT, changed: STORY_CHANGED_TOAST, visibility_changed: PUBLISH_VISIBILITY_CHANGED_TOAST, story_deleted: STORY_DELETED_TEXT };
/** Refusals the card itself answers once it is read again, or that are shown another way. */
const QUIET = new Set(['partner_gone', 'earlier_version', 'existing_story', 'needs_warning']);

/** Publish under the latest story. No position is needed; a public story always asks first, and Go back publishes nothing. */
export function StoryPublishRow({ draft, all, userId, onChanged }: { draft: ClarifyDraft; all: ClarifyDraft[]; userId: string; onChanged: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [existing, setExisting] = useState<{ storyId: string | null } | null>(null);
  const pending = useRef(false);
  const visibility = draft.visibility ?? 'private';
  const partner = draft.linkPointId ? all.find((d) => d.kind !== 'story' && d.point?.id === draft.linkPointId) : undefined;
  const toChat = storyToChat(draft, all); // decision 31: a chat card's thread has no point draft, the server says it
  const publish = async (warningAck: boolean) => {
    if (pending.current) return;
    if (visibility === 'public' && !warningAck) { setAsking(true); return; }
    pending.current = true;
    setBusy(true);
    const text = draft.storyText ?? '';
    try {
      const r = await publishClarifyStory(draft.id, { visibility, warningAck, expectedText: text });
      if (r.status === 'refused') {
        if (r.code === 'existing_story') setExisting({ storyId: r.storyId ?? null });
        if (r.code === 'needs_warning') setAsking(true);
        if (!QUIET.has(r.code)) toast(REFUSED_TOAST[r.code] ?? CLARIFY_FAILED_TOAST);
      } else {
        if (r.status === 'published') {
          trackStoryCreated({ storyId: r.storyId, text: text.trim(), visibility, linked: r.linked, pointId: draft.linkPointId });
          trackDraftPublished({ half: 'story', visibility, linked: r.linked, order: partner ? 'second' : 'first' });
        }
        // 'already' too: the first answer may have been lost, and the card still shows no story
        if (draft.linkPointId) emitPointStoriesChanged(draft.linkPointId);
        runOffer(r.offer);
      }
      onChanged();
    } catch {
      toast.error(CLARIFY_FAILED_TOAST);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  if (existing) return <div className="px-3 pt-1"><ExistingStory storyId={existing.storyId} userId={userId} /></div>;
  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-2 px-3 pt-1" data-testid="clarify-story-row">
        <Button type="button" className={cn('h-11 min-h-11 px-4', busy && 'opacity-50')} aria-disabled={busy} onClick={() => void publish(false)} data-testid={`clarify-publish-${draft.id}`}>
          {toChat ? PUBLISH_LABEL : PUBLISH_MIRROR_LABEL}
        </Button>
      </div>
      <PublishDialog
        open={asking} onOpenChange={setAsking} variant="default" confirmClassName="bg-blue-600 hover:bg-blue-700" title={STORY_WARNING_TITLE} description={STORY_WARNING_BODY}
        confirmLabel={PUBLISH_MIRROR_LABEL} cancelLabel={GO_BACK_LABEL} onConfirm={() => { setAsking(false); void publish(true); }}
      />
    </>
  );
}

/** "Which of these did you say?" Nothing is ticked beforehand and only ticked lines are used. */
export function TickList({ draft, onChanged }: { draft: ClarifyDraft; onChanged: () => void }) {
  const [ticked, setTicked] = useState<string[]>([]);
  const pending = useRef(false);
  const lines = (draft.tickLines ?? []).slice(0, 8);
  const send = async (ids: string[]) => {
    if (pending.current) return;
    pending.current = true;
    try {
      const r = await tickClarifyLines(draft.id, ids);
      if (r.status === 'busy') toast(CLARIFY_BUSY_TOAST);
      else if (r.status === 'refused' && r.code === 'bad_lines') toast.error(CLARIFY_FAILED_TOAST);
      else if (r.status === 'started' || r.status === 'ask') trackTicked(ids.length);
      if (r.status === 'started') void runClarifyDraft(r.draftId);
      onChanged();
    } catch {
      toast.error(CLARIFY_FAILED_TOAST);
    } finally {
      pending.current = false;
    }
  };
  return (
    <div className="space-y-2" data-testid={`clarify-ticks-${draft.id}`}>
      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {lines.map((l) => (
          <li key={l.id}>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2.5 text-sm text-foreground hover:bg-muted">
              <Checkbox className="mt-0.5 border-blue-600 data-[state=checked]:bg-blue-600" checked={ticked.includes(l.id)} onCheckedChange={(c) => setTicked((all) => (c === true ? [...all, l.id] : all.filter((x) => x !== l.id)))} />
              <span className="min-w-0 flex-1 break-words">“{l.text}”</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap justify-end gap-2">
        {ticked.length === 0
          ? <Button type="button" variant="outline" className={OUTLINE} onClick={() => void send([])}>{NONE_OF_THESE_LABEL}</Button>
          : <Button type="button" className="h-11 min-h-11 px-4" onClick={() => void send(lines.map((l) => l.id).filter((id) => ticked.includes(id)))}>{DRAFT_MY_STORY_LABEL}</Button>}
      </div>
    </div>
  );
}
