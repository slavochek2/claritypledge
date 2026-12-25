/**
 * @file p1915-letter-snapshot-scope.test.ts
 * @description P1915: a sealed letter holds only stories its sender may read, and a doc link
 * keeps the story it was created with.
 *
 * WHY THIS LANE: the checks run as a signed-in member through the app's own client and
 * services (`@/lib/supabase`, `lettersService`, `docsService`), against the real policies,
 * grants and the real seal function. See vitest.config.ts beside this file.
 *
 * Runs against the TEST project only:
 *   npm run test:integration -- src/tests/integration/p1915-letter-snapshot-scope.test.ts
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { supabase } from '@/lib/supabase';
import { docsService } from '@/app/data/docs-service';
import * as lettersService from '@/app/data/letters-service';

import { supabaseAdmin } from '../../../e2e/helpers/supabase-admin';
import { createTestUser, deleteTestUser, TEST_PASSWORD, type TestUser } from '../../../e2e/helpers/test-user';
import { createTestStory } from '../../../e2e/helpers/test-story';
import {
  createTestAgentAccount,
  deleteTestAgentAccount,
  type TestAgentAccount,
} from '../../../e2e/helpers/test-agent-account';

const RUN = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;

type Snapshot = { story_id: string; point_config: { storyText?: string; storyAuthorId?: string } };

async function seedDoc(ownerId: string, title: string, visibility: 'public' | 'private'): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from('clarity_docs')
    .insert({ owner_id: ownerId, title, visibility })
    .select('id')
    .single();
  if (error || !data) throw new Error(`seed doc "${title}": ${error?.message}`);
  return data.id as string;
}

async function seedLink(docId: string, storyId: string, position: number): Promise<void> {
  const { error } = await supabaseAdmin
    .from('doc_stories')
    .insert({ doc_id: docId, story_id: storyId, position, point_config: {} });
  if (error) throw new Error(`seed link: ${error.message}`);
}

async function linkedStoryIds(docId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('doc_stories')
    .select('story_id, position')
    .eq('doc_id', docId)
    .order('position', { ascending: true });
  if (error) throw new Error(`read links: ${error.message}`);
  return (data ?? []).map((r) => r.story_id as string);
}

async function snapshotsOf(letterId: string): Promise<Snapshot[]> {
  const { data, error } = await supabaseAdmin
    .from('letter_story_snapshots')
    .select('story_id, point_config')
    .eq('letter_id', letterId)
    .order('position', { ascending: true });
  if (error) throw new Error(`read snapshots: ${error.message}`);
  return (data ?? []) as Snapshot[];
}

/** Every snapshot of this story, in any letter. */
async function copiesOfStory(storyId: string): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from('letter_story_snapshots')
    .select('letter_id')
    .eq('story_id', storyId);
  if (error) throw new Error(`read copies: ${error.message}`);
  return (data ?? []).length;
}

describe('P1915: a sealed letter holds only stories its sender may read', () => {
  let sender: TestUser;
  let other: TestUser;
  let agent: TestAgentAccount;

  const docIds: string[] = [];
  const storyIds: string[] = [];

  // The other member's content.
  let otherPrivateDoc: string;
  let otherPrivateStory: string;
  let otherPrivateStory2: string;
  let otherPrivateStory3: string;
  let otherPublicDoc: string;
  let otherPublicStory: string;
  let otherMixedDoc: string;
  let otherMixedPublicStory: string;

  // The sender's content.
  let ownDoc: string;
  let ownStory: string;
  let agentStory: string;
  let ownDoc2: string;
  let ownStory2: string;
  let ownDoc3: string;
  let ownStory3: string;
  let otherPrivateStory4: string;

  const text = {
    otherPrivate: `P1915 other private ${RUN}`,
    otherPrivate2: `P1915 other private two ${RUN}`,
    otherPrivate3: `P1915 other private three ${RUN}`,
    otherPublic: `P1915 other public ${RUN}`,
    otherMixedPublic: `P1915 other mixed public ${RUN}`,
    own: `P1915 own private ${RUN}`,
    own2: `P1915 own private two ${RUN}`,
    agent: `P1915 agent private ${RUN}`,
    own3: `P1915 own private three ${RUN}`,
    otherPrivate4: `P1915 other private four ${RUN}`,
  };

  /** A draft written by a server role, so the seal's own check is what the test reaches. */
  async function seedDraft(sourceDocId: string): Promise<string> {
    const { data, error } = await supabaseAdmin
      .from('clarity_letters')
      .insert({ source_doc_id: sourceDocId, sender_id: sender.user.id, mode: 'one-to-one' })
      .select('id')
      .single();
    if (error || !data) throw new Error(`seed draft: ${error?.message}`);
    return data.id as string;
  }

  async function statusOf(letterId: string): Promise<string> {
    const { data, error } = await supabaseAdmin.from('clarity_letters').select('status').eq('id', letterId).single();
    if (error || !data) throw new Error(`read letter: ${error?.message}`);
    return data.status as string;
  }

  async function story(authorId: string, content: string, visibility: 'public' | 'private'): Promise<string> {
    const s = await createTestStory(authorId, { content, visibility });
    storyIds.push(s.id);
    return s.id;
  }

  async function doc(ownerId: string, title: string, visibility: 'public' | 'private'): Promise<string> {
    const id = await seedDoc(ownerId, `P1915 ${title} ${RUN}`, visibility);
    docIds.push(id);
    return id;
  }

  beforeAll(async () => {
    sender = await createTestUser({ name: 'P1915 Sender' });
    other = await createTestUser({ name: 'P1915 Other Member' });
    agent = await createTestAgentAccount();

    otherPrivateStory = await story(other.user.id, text.otherPrivate, 'private');
    otherPrivateStory2 = await story(other.user.id, text.otherPrivate2, 'private');
    otherPrivateStory3 = await story(other.user.id, text.otherPrivate3, 'private');
    otherPublicStory = await story(other.user.id, text.otherPublic, 'public');
    otherMixedPublicStory = await story(other.user.id, text.otherMixedPublic, 'public');
    const placeholder = await story(other.user.id, `P1915 placeholder ${RUN}`, 'public');

    otherPrivateDoc = await doc(other.user.id, 'other private doc', 'private');
    await seedLink(otherPrivateDoc, otherPrivateStory, 0);

    otherPublicDoc = await doc(other.user.id, 'other public doc', 'public');
    await seedLink(otherPublicDoc, otherPublicStory, 0);

    // A public doc whose second link was moved to a private story after it was created.
    otherMixedDoc = await doc(other.user.id, 'other mixed doc', 'public');
    await seedLink(otherMixedDoc, otherMixedPublicStory, 0);
    await seedLink(otherMixedDoc, placeholder, 1);
    const moved = await supabaseAdmin
      .from('doc_stories')
      .update({ story_id: otherPrivateStory3 })
      .eq('doc_id', otherMixedDoc)
      .eq('story_id', placeholder)
      .select('story_id');
    if (moved.error || moved.data?.length !== 1) throw new Error(`seed mixed doc: ${moved.error?.message}`);

    ownStory = await story(sender.user.id, text.own, 'private');
    ownStory2 = await story(sender.user.id, text.own2, 'private');
    agentStory = await story(agent.profileId, text.agent, 'private');

    // The sender's own doc, with an agent-written story a server write placed there.
    ownDoc = await doc(sender.user.id, 'own doc', 'private');
    await seedLink(ownDoc, ownStory, 0);
    await seedLink(ownDoc, agentStory, 1);

    ownDoc2 = await doc(sender.user.id, 'own doc two', 'private');
    await seedLink(ownDoc2, ownStory2, 0);

    // The sender's own doc, holding a link to another member's private story (a server write).
    ownStory3 = await story(sender.user.id, text.own3, 'private');
    otherPrivateStory4 = await story(other.user.id, text.otherPrivate4, 'private');
    ownDoc3 = await doc(sender.user.id, 'own doc three', 'private');
    await seedLink(ownDoc3, ownStory3, 0);
    await seedLink(ownDoc3, otherPrivateStory4, 1);

    const { error } = await supabase.auth.signInWithPassword({ email: sender.email, password: TEST_PASSWORD });
    if (error) throw new Error(`sign in: ${error.message}`);
  });

  afterAll(async () => {
    // Every step runs even when an earlier one fails; what failed is reported at the end, so
    // rows left on the shared TEST server are never left silently.
    const failures: string[] = [];
    const step = async (what: string, run: () => PromiseLike<unknown>) => {
      try {
        const res = (await run()) as { error?: { message: string } | null } | undefined;
        if (res?.error) failures.push(`${what}: ${res.error.message}`);
      } catch (e) {
        failures.push(`${what}: ${e instanceof Error ? e.message : String(e)}`);
      }
    };

    await step('sign out', () => supabase.auth.signOut());
    if (sender?.user?.id) {
      const letters = await supabaseAdmin.from('clarity_letters').select('id').eq('sender_id', sender.user.id);
      if (letters.error) failures.push(`list letters: ${letters.error.message}`);
      for (const l of letters.data ?? []) {
        await step(`deliveries of letter ${l.id}`, () => supabaseAdmin.from('letter_deliveries').delete().eq('letter_id', l.id));
        await step(`snapshots of letter ${l.id}`, () => supabaseAdmin.from('letter_story_snapshots').delete().eq('letter_id', l.id));
        await step(`letter ${l.id}`, () => supabaseAdmin.from('clarity_letters').delete().eq('id', l.id));
      }
    }
    for (const id of docIds) await step(`links of doc ${id}`, () => supabaseAdmin.from('doc_stories').delete().eq('doc_id', id));
    for (const id of docIds) await step(`doc ${id}`, () => supabaseAdmin.from('clarity_docs').delete().eq('id', id));
    for (const id of storyIds) await step(`story ${id}`, () => supabaseAdmin.from('stories').delete().eq('id', id));
    if (agent?.profileId) await step('agent account', () => deleteTestAgentAccount(agent.profileId));
    if (sender?.user?.id) await step('sender', () => deleteTestUser(sender.user.id));
    if (other?.user?.id) await step('other member', () => deleteTestUser(other.user.id));

    if (failures.length > 0) {
      throw new Error(`P1915 teardown left rows on TEST (${failures.length}):\n  ${failures.join('\n  ')}`);
    }
  });

  it('a letter is not sealed from a doc its sender cannot open', async () => {
    const letterId = await seedDraft(otherPrivateDoc);

    const sealed = await supabase.rpc('seal_and_send_letter', { p_letter_id: letterId });
    expect.soft(sealed.error?.message ?? 'no error', 'the seal must be refused').toContain('Letter source is not available');
    expect.soft(await snapshotsOf(letterId)).toEqual([]);
    expect.soft(await statusOf(letterId)).toBe('draft');

    // The same rule holds when a server role calls the seal for that sender.
    const byServer = await supabaseAdmin.rpc('seal_and_send_letter', { p_letter_id: letterId });
    expect.soft(byServer.error?.message ?? 'no error', 'the seal must be refused for a server role too').toContain(
      'Letter source is not available',
    );
    expect.soft(await snapshotsOf(letterId)).toEqual([]);

    expect(await copiesOfStory(otherPrivateStory), 'no letter may hold this story').toBe(0);
  });

  it('a draft moved onto a doc its sender cannot open is not sealed either', async () => {
    const letter = await lettersService.createLetter(ownDoc, sender.user.id, 'one-to-one');

    // The sender cannot move it there.
    const moved = await supabase
      .from('clarity_letters')
      .update({ source_doc_id: otherPrivateDoc })
      .eq('id', letter.id)
      .select('source_doc_id');
    expect.soft(moved.error?.message ?? 'no error', 'moving a draft onto that doc must be refused').toContain('row-level security');

    // A server role can, and the seal still refuses it.
    const forced = await supabaseAdmin
      .from('clarity_letters')
      .update({ source_doc_id: otherPrivateDoc })
      .eq('id', letter.id)
      .select('source_doc_id');
    expect(forced.error, `setup: the draft was not moved: ${forced.error?.message}`).toBeNull();
    expect(forced.data, 'setup: the draft was not moved').toEqual([{ source_doc_id: otherPrivateDoc }]);

    const sealed = await lettersService.sealLetter(letter.id, [], []);
    expect.soft(sealed.success, 'the seal must be refused').toBe(false);
    expect.soft(sealed.error ?? 'no error').toContain('Letter source is not available');
    expect.soft(await statusOf(letter.id)).toBe('draft');

    expect(await snapshotsOf(letter.id)).toEqual([]);
    expect(await copiesOfStory(otherPrivateStory), 'no letter may hold this story').toBe(0);
  });

  it('a member creates a letter only as a draft, from a doc they can open', async () => {
    const asSealed = await supabase
      .from('clarity_letters')
      .insert({ source_doc_id: ownDoc, sender_id: sender.user.id, mode: 'one-to-one', status: 'sealed' })
      .select('id');
    expect.soft(asSealed.error?.message ?? 'no error', 'a letter created as sealed must be refused').toContain('row-level security');

    const fromClosedDoc = await supabase
      .from('clarity_letters')
      .insert({ source_doc_id: otherPrivateDoc, sender_id: sender.user.id, mode: 'one-to-one' })
      .select('id');
    expect.soft(fromClosedDoc.error?.message ?? 'no error', 'a letter from a doc the sender cannot open must be refused').toContain(
      'row-level security',
    );

    const { data: rows, error } = await supabaseAdmin
      .from('clarity_letters')
      .select('id, status, source_doc_id')
      .eq('sender_id', sender.user.id)
      .or(`source_doc_id.eq.${otherPrivateDoc},and(status.eq.sealed,sealed_at.is.null)`);
    expect(error, `read letters: ${error?.message}`).toBeNull();
    // Drafts seeded by a server role onto that doc belong to the two tests above; none may be sealed.
    expect((rows ?? []).filter((r) => r.status !== 'draft')).toEqual([]);
  });

  it('a member cannot mark a draft sealed without the seal', async () => {
    const letter = await lettersService.createLetter(ownDoc2, sender.user.id, 'one-to-one');

    // An edit that leaves it a draft from a doc the sender can open is still accepted.
    const edited = await supabase
      .from('clarity_letters')
      .update({ responses_mode: 'off' })
      .eq('id', letter.id)
      .select('responses_mode');
    expect(edited.error, `a sender may still edit their own draft: ${edited.error?.message}`).toBeNull();
    expect(edited.data).toEqual([{ responses_mode: 'off' }]);

    const patched = await supabase
      .from('clarity_letters')
      .update({ status: 'sealed' })
      .eq('id', letter.id)
      .select('status');
    expect.soft(patched.error?.message ?? 'no error', 'marking a draft sealed must be refused').toContain('row-level security');
    expect(await statusOf(letter.id)).toBe('draft');
    expect(await snapshotsOf(letter.id)).toEqual([]);
  });

  it("another member's private story linked into the sender's own doc is left out", async () => {
    expect(await linkedStoryIds(ownDoc3), 'setup: the doc holds both links').toEqual([ownStory3, otherPrivateStory4]);

    const letter = await lettersService.createLetter(ownDoc3, sender.user.id, 'one-to-one');
    const sealed = await lettersService.sealLetter(letter.id, [], []);
    expect(sealed.success, `seal failed: ${sealed.error}`).toBe(true);

    const snaps = await snapshotsOf(letter.id);
    expect.soft(snaps.map((s) => s.story_id)).toEqual([ownStory3]);
    expect.soft(JSON.stringify(snaps)).not.toContain(text.otherPrivate4);
    expect(await copiesOfStory(otherPrivateStory4), 'no letter may hold this story').toBe(0);
  });

  it('a doc link keeps the story and the doc it was created with', async () => {
    const toStory = await supabase
      .from('doc_stories')
      .update({ story_id: otherPrivateStory2 })
      .eq('doc_id', ownDoc2)
      .eq('story_id', ownStory2)
      .select('story_id');
    expect(toStory.error?.message ?? 'no error', 'changing the story of a link must be refused').toContain('permission denied');
    expect(toStory.data, 'a refused update returns no row').toBeNull();
    expect(await linkedStoryIds(ownDoc2)).toEqual([ownStory2]);

    const toDoc = await supabase
      .from('doc_stories')
      .update({ doc_id: ownDoc })
      .eq('doc_id', ownDoc2)
      .eq('story_id', ownStory2)
      .select('doc_id');
    expect(toDoc.error?.message ?? 'no error', 'moving a link to another doc must be refused').toContain('permission denied');
    expect(toDoc.data, 'a refused update returns no row').toBeNull();
    expect(await linkedStoryIds(ownDoc2)).toEqual([ownStory2]);
    expect(await linkedStoryIds(ownDoc)).toEqual([ownStory, agentStory]);

    const letter = await lettersService.createLetter(ownDoc2, sender.user.id, 'one-to-one');
    const sealed = await lettersService.sealLetter(letter.id, [], []);
    expect(sealed.success, `seal failed: ${sealed.error}`).toBe(true);
    expect((await snapshotsOf(letter.id)).map((s) => s.story_id)).toEqual([ownStory2]);
    expect(await copiesOfStory(otherPrivateStory2), 'no letter may hold this story').toBe(0);
  });

  it("a story the sender may not read is left out of a letter from another member's public doc", async () => {
    // The link was re-pointed by a server role in beforeAll (a client can no longer do it), so this
    // exercises the seal's own filter. The fixture must really hold both links, or the test proves nothing.
    expect(await linkedStoryIds(otherMixedDoc), 'setup: the doc holds both links').toEqual([
      otherMixedPublicStory,
      otherPrivateStory3,
    ]);

    const letter = await lettersService.createLetter(otherMixedDoc, sender.user.id, 'one-to-one');
    const sealed = await lettersService.sealLetter(letter.id, [], []);
    expect(sealed.success, `seal failed: ${sealed.error}`).toBe(true);

    const snaps = await snapshotsOf(letter.id);
    expect(snaps.map((s) => s.story_id)).toEqual([otherMixedPublicStory]);
    expect(JSON.stringify(snaps)).not.toContain(text.otherPrivate3);
    expect(await copiesOfStory(otherPrivateStory3), 'no letter may hold this story').toBe(0);
  });

  it('reordering stories and saving point settings in an own doc still work', async () => {
    await docsService.reorderStories(ownDoc, [agentStory, ownStory]);
    expect(await linkedStoryIds(ownDoc)).toEqual([agentStory, ownStory]);

    await docsService.reorderStories(ownDoc, [ownStory, agentStory]);
    expect(await linkedStoryIds(ownDoc)).toEqual([ownStory, agentStory]);

    await docsService.updatePointConfig(ownDoc, ownStory, { order: [], hidden: [] });
    const { data: row } = await supabaseAdmin
      .from('doc_stories')
      .select('point_config')
      .eq('doc_id', ownDoc)
      .eq('story_id', ownStory)
      .single();
    expect(row?.point_config).toEqual({ order: [], hidden: [] });
  });

  it('a letter from an own doc holding an agent-written private story seals in full', async () => {
    const letter = await lettersService.createLetter(ownDoc, sender.user.id, 'one-to-one');
    const sealed = await lettersService.sealLetter(letter.id, [], []);
    expect(sealed.success, `seal failed: ${sealed.error}`).toBe(true);

    // Read as the sender, the way the app does.
    const { data, error } = await supabase
      .from('letter_story_snapshots')
      .select('story_id, point_config')
      .eq('letter_id', letter.id)
      .order('position', { ascending: true });
    expect(error).toBeNull();
    const snaps = (data ?? []) as Snapshot[];
    expect(snaps.map((s) => s.story_id)).toEqual([ownStory, agentStory]);
    expect(snaps[0]!.point_config.storyText).toBe(text.own);
    expect(snaps[1]!.point_config.storyText).toBe(text.agent);
    expect(snaps[1]!.point_config.storyAuthorId).toBe(agent.profileId);
  });

  it.each(['one-to-one', 'one-to-many'] as const)(
    "a %s letter from another member's public doc seals with its public story",
    async (mode) => {
      const loaded = await docsService.getDoc(otherPublicDoc);
      expect(loaded, 'a public doc loads for any member').not.toBeNull();

      const letter = await lettersService.createLetter(otherPublicDoc, sender.user.id, mode);
      const sealed = await lettersService.sealLetter(letter.id, [], []);
      expect(sealed.success, `seal failed: ${sealed.error}`).toBe(true);

      const snaps = await snapshotsOf(letter.id);
      expect(snaps.map((s) => s.story_id)).toEqual([otherPublicStory]);
      expect(snaps[0]!.point_config.storyText).toBe(text.otherPublic);
    },
  );
});
