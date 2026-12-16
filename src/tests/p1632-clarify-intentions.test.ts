/**
 * P1632 decision 30: a story guess is an INTENTION (one short line, about 12 words, from the owner's side), not a story. Tapping one drafts the full
 * story from the intention plus the context. Server side, offline: the length cap in guess parsing, the guess prompt, and the story request that follows
 * a pick (the intention is the topic to expand, never the text to copy).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseGuessResponse, GUESS_MAX_WORDS, type GuessRun } from '../../supabase/functions/clarify-draft/guess-model';
import { buildStoryRequest, parseStoryResponse, type StoryRun } from '../../supabase/functions/clarify-draft/clarify-story';
import { CLARIFY_GUESS_SYSTEM_PROMPT } from '../../supabase/functions/clarify-draft/clarify-guess-prompt.generated';
import { CLARIFY_STORY_SYSTEM_PROMPT } from '../../supabase/functions/clarify-draft/clarify-story-prompt.generated';

const body = (o: unknown) => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(o) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
const run: GuessRun = { target: 'story', place: 'B', context: { point: { id: 'p', text: 'She should confirm the time', owner_position: 'agree' }, rows: [{ id: 'r1', text: 'I need a fixed time', who: 'owner' }] } };
const guesses = (gs: unknown[]) => { const o = parseGuessResponse(body({ decision: 'guesses', guesses: gs }), run); return o.ok && o.decision === 'guesses' ? o.guesses : o.ok ? o.decision : o.code; };
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

describe('a guess is a short intention (decision 30)', () => {
  it('the cap is about twelve words', () => expect(GUESS_MAX_WORDS).toBeGreaterThanOrEqual(12));
  it('CONTROL: an intention at the cap stays', () => expect(guesses([words(GUESS_MAX_WORDS)])).toEqual([words(GUESS_MAX_WORDS)]));
  it('one word over the cap is dropped, a short one beside it stays', () => {
    expect(guesses([words(GUESS_MAX_WORDS + 1), 'Why I need her to confirm the pickup time'])).toEqual(['Why I need her to confirm the pickup time']);
  });
  it('a sentence of narration is dropped; when every guess is too long the Mirror asks (nothing usable left)', () => {
    expect(guesses([words(40), words(30)])).toBe('ask');
  });
  it('a guess of more than 14 words is dropped whole even when cutting it to 120 characters would leave 14 or fewer (no mid-sentence fragment)', () => {
    const long20 = Array.from({ length: 20 }, () => 'abcdefgh').join(' '); // 179 characters: the 120-character cut would hold 13 words
    expect(guesses([long20, 'Why I need her to confirm the pickup time'])).toEqual(['Why I need her to confirm the pickup time']);
    expect(guesses([long20])).toBe('ask');
  });
  it('a guess that is a question (ends with ? or the full-width mark) is dropped', () => {
    expect(guesses(['Why do I need her to confirm the time?', 'Why I need her to confirm the time \uFF1F', 'Why I need her to confirm the time'])).toEqual(['Why I need her to confirm the time']);
  });
  it('a long line of 400 characters without spaces is cut, not kept whole', () => {
    const g = guesses(['x'.repeat(400)]);
    expect(Array.isArray(g) && Array.from(g[0] as string).length).toBeLessThanOrEqual(120);
  });
});

describe('the guess prompt asks for intentions', () => {
  it('a guess is a statement of intention from the owner\'s side, never a question', () => {
    expect(CLARIFY_GUESS_SYSTEM_PROMPT).toMatch(/never a question/i);
    expect(CLARIFY_GUESS_SYSTEM_PROMPT).toMatch(/Why I want to decide myself what happens to my things/);
  });

  it('names an intention, the length, the owner\'s side, and forbids narration; no longer asks for two-sentence answers', () => {
    const p = CLARIFY_GUESS_SYSTEM_PROMPT;
    expect(p).toMatch(/intention/i);
    expect(p).toMatch(/about 12 words/);
    expect(p).toMatch(/Why I need her to confirm the pickup time/);
    expect(p).toMatch(/no narration/i);
    expect(p).not.toMatch(/One or two short plain sentences/);
    expect(p).not.toMatch(/at most 300 characters/);
  });
  it('the source file and the generated file agree on it', () => {
    expect(readFileSync(join(__dirname, '../../supabase/functions/clarify-draft/guess-adapter.md'), 'utf8')).toMatch(/about 12 words/);
  });
});

const L1 = 'a1000000-0000-4000-8000-000000000001';
const storyRun = (over: Partial<StoryRun> = {}): StoryRun => ({
  owner_lines: [{ id: L1, text: 'Last week she said she would come at five and came at seven.' }], owner_instruction: null, previous_story: null,
  owner_topic: 'Why I need her to confirm the pickup time', point: { text: 'She should confirm the pickup time', owner_position: 'agree' }, ...over,
});
const text = (r: ReturnType<typeof buildStoryRequest>) => (r as { contents: Array<{ parts: Array<{ text: string }> }> }).contents[0]!.parts[0]!.text;

describe('the story run after a picked intention (decision 30)', () => {
  it('carries the intention as the topic, the owner\'s vote, and the owner\'s lines, and the intention is not an instruction', () => {
    const t = text(buildStoryRequest(storyRun()));
    expect(t).toContain('Why I need her to confirm the pickup time');
    expect(t).toContain('"owner_topic"');
    expect(t).toContain('"owner_position":"agree"');
    expect(t).toContain('came at seven');
    expect(t).toContain('"owner_instruction":null');
  });
  it('CONTROL: a run with no pick sends no topic and no point', () => {
    const t = text(buildStoryRequest(storyRun({ owner_topic: null, point: null })));
    expect(t).toContain('"owner_topic":null');
    expect(t).toContain('"point":null');
  });
  it('the story prompt says the topic is to expand, not to copy, and that the story links to the point', () => {
    const p = CLARIFY_STORY_SYSTEM_PROMPT;
    expect(p).toMatch(/owner_topic/);
    expect(p).toMatch(/never the text to copy/i);
    expect(p).toMatch(/owner_position/);
  });
  it('a picked story that cites only the intention is valid: stored as the owner\'s own words, never as "topic"', () => {
    const only = parseStoryResponse(body({ decision: 'story', sentences: [{ text: 'I need her to confirm the time.', line_ids: ['topic'] }] }), storyRun({ owner_lines: [] }));
    expect(only).toMatchObject({ ok: true, decision: 'story', cited: ['instruction'] });
    // a sentence the two-sentence cut drops never costs a rewrite (Gemini r18 #3)
    const cut = parseStoryResponse(body({ decision: 'story', sentences: [
      { text: 'I want to decide this myself.', line_ids: ['topic'] },
      { text: 'It is my choice.', line_ids: ['topic'] },
      { text: 'You never listen to me.', line_ids: ['topic'] },
    ] }), storyRun({ owner_lines: [] }));
    expect(cut).toMatchObject({ ok: true, decision: 'story', text: 'I want to decide this myself. It is my choice.', violations: 0 });
    const ok = parseStoryResponse(body({ decision: 'story', sentences: [{ text: 'She came at seven, not five.', line_ids: [L1] }, { text: 'I need her to confirm.', line_ids: ['topic', L1] }] }), storyRun());
    expect(ok).toMatchObject({ ok: true, decision: 'story', cited: [L1, 'instruction'] });
  });
  it('a model "ask" after a pick is the run\'s own code (retried once, then a failure), never the open question', () => {
    expect(parseStoryResponse(body({ decision: 'ask', sentences: null }), storyRun())).toMatchObject({ ok: false, code: 'asked' });
  });
  it('the story prompt: the intention is the owner\'s answer, never "ask" after a pick, nothing thrown away; the firmer retry says to write the story', async () => {
    const p = CLARIFY_STORY_SYSTEM_PROMPT;
    expect(p).toMatch(/Never answer "ask" when `owner_topic` is not null/i);
    expect(p).toMatch(/the intention IS the owner's answer/i);
    expect(p).not.toMatch(/thrown away/i);
    expect(p).not.toMatch(/answer "ask" when `owner_lines` hold nothing/i);
    expect(p).toMatch(/inventing no event, place, name or feeling/i);
    expect(p).not.toMatch(/do not repeat it as a sentence of its own/i);
    const { STORY_FIRMER } = await import('../../supabase/functions/clarify-draft/clarify-story');
    expect(STORY_FIRMER).toMatch(/do not answer "ask"/);
    expect(STORY_FIRMER).toMatch(/"topic"/);
    expect(STORY_FIRMER).not.toMatch(/owner_topic/);
    expect(STORY_FIRMER).toMatch(/"instruction"/);
  });
  it('CONTROL: without a pick the topic id is not allowed at all', () => {
    const o = parseStoryResponse(body({ decision: 'story', sentences: [{ text: 'x.', line_ids: ['topic'] }] }), storyRun({ owner_topic: null, point: null }));
    expect(o).toMatchObject({ ok: false, code: 'uncited' });
  });
});

describe('a story from a picked intention is told to a reader who was not there (founder, 2026-12-05)', () => {
  // synthetic text only: the owner's line is a direct appeal to the partner, the way a chat message often is
  const APPEAL = 'You said you would confirm the pickup time and then you went quiet again, please just tell me the time tonight.';
  const run = (over: Partial<StoryRun> = {}): StoryRun => storyRun({ owner_lines: [{ id: L1, text: APPEAL }], ...over });
  const story = (sentences: Array<{ text: string; line_ids: string[] }>) => parseStoryResponse(body({ decision: 'story', sentences }), run());

  it('CONTROL: a paraphrase in the first person, told to a stranger, is kept', () => {
    const o = story([{ text: 'Last week the pickup time was never confirmed and I waited at the school gate for an hour.', line_ids: [L1] }, { text: 'So I decided I need a fixed time from anyone who picks up my child.', line_ids: ['topic', L1] }]);
    expect(o).toMatchObject({ ok: true, decision: 'story' });
  });
  it('a sentence that reuses the owner\'s line is sent back to be rewritten', () => {
    expect(story([{ text: 'I said you would confirm the pickup time and then you went quiet again, please just tell me the time tonight.', line_ids: [L1] }]))
      .toMatchObject({ ok: false, code: 'rewrite' });
    expect(story([{ text: 'Then went quiet again, please just tell me the time tonight.', line_ids: [L1] }])).toMatchObject({ ok: false, code: 'rewrite' });
  });
  it('a sentence that speaks to the partner is sent back to be rewritten (English and Russian)', () => {
    expect(story([{ text: 'I need you to confirm the time.', line_ids: ['topic'] }])).toMatchObject({ ok: false, code: 'rewrite' });
    expect(story([{ text: 'Мне нужно, чтобы ты подтвердила время.', line_ids: ['topic'] }])).toMatchObject({ ok: false, code: 'rewrite' });
  });
  it('CONTROL: without a pick neither check applies (the owner typed these words)', () => {
    const o = parseStoryResponse(body({ decision: 'story', sentences: [{ text: 'I need you to confirm the time.', line_ids: [L1] }] }), run({ owner_topic: null, point: null }));
    expect(o).toMatchObject({ ok: true, decision: 'story' });
  });
  it('the story prompt asks for the experience, the reasoning step, the stance and the vote; for a stranger; never "you"; paraphrase and cite', () => {
    const p = CLARIFY_STORY_SYSTEM_PROMPT;
    expect(p).toMatch(/how the owner came to (their|the) stance/i);
    expect(p).toMatch(/concrete event/i);
    expect(p).toMatch(/reasoning step/i);
    expect(p).toMatch(/reader who was not there/i);
    expect(p).toMatch(/never address(ed)? (to )?(the|anyone)/i);
    expect(p).toMatch(/paraphrase/i);
    expect(p).toMatch(/never reuse/i);
  });
});

describe('a story never states the owner\'s position (decision 32)', () => {
  const run = storyRun({ owner_lines: [{ id: L1, text: 'The pickup time moved twice last week and nobody told me.' }] });
  const verdict = (text: string) => parseStoryResponse(body({ decision: 'story', sentences: [{ text, line_ids: [L1] }] }), run);
  const strict = (text: string) => verdict(text).ok === false && (verdict(text) as { code: string }).code === 'rewrite';
  it('a sentence that states agreement, disagreement or doubt is a violation, in English and Russian', () => {
    for (const t of ['So I disagree with her.', 'So I agree with the point.', 'I do not agree with this.', 'In the end I am unsure.', 'I am not sure she is right.',
      'Поэтому я не согласен с этим.', 'Поэтому я согласна с этим.', 'Я не уверен, что она права.', 'Я против этого.']) expect(strict(t), t).toBe(true);
  });
  it('CONTROL: the experience and the reasoning step are not violations', () => {
    for (const t of ['Twice the plan changed on me and I stood at the gate for an hour.', 'We agreed on five and she came at seven.', 'I learned that a plan nobody confirms is not a plan.',
      'Мы договорились на пять, а она пришла в семь.']) expect(strict(t), t).toBe(false);
  });
  it('CONTROL: without a pick the same sentence is just the owner\'s words', () => {
    expect(parseStoryResponse(body({ decision: 'story', sentences: [{ text: 'So I disagree with her.', line_ids: [L1] }] }), { ...run, owner_topic: null, point: null })).toMatchObject({ ok: true });
  });
  it('the story prompt ends on the reasoning, never states the vote, and keeps it only to point the reasoning the right way', () => {
    const p = CLARIFY_STORY_SYSTEM_PROMPT;
    expect(p).not.toMatch(/ending where the stance meets|End by tying the stance/i);
    expect(p).toMatch(/never state the owner's position/i);
    expect(p).toMatch(/then stop/i);
    expect(p).toMatch(/in any language/i);
  });
});

