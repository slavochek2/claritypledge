/**
 * @file score-face.ts
 * @description The Mac scorer (P1876): collects the recordings, reads them, and compares what the avatar draws with
 * what was asked, for this checkout and for an earlier commit. Prints numbers only, never a picture.
 *
 *   npx --no-install tsx scripts/face-take/score-face.ts                     newest recording of each kind
 *   npx --no-install tsx scripts/face-take/score-face.ts a.facetake b.facetake
 *   ... --against <commit>   the version to beat (round 2 unless given), or "none"
 *   ... --rate 15            as on a phone that reads only 15 faces a second
 *   ... --fresh              read the video again instead of using the stored numbers
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { learnSetup, play, type FaceCode, type Setup, type TakeReadings } from '../../src/app/tree/face-avatar/takes/replay';
import { AT_REST, cameraRate, scoreTake, type PromptScore } from '../../src/app/tree/face-avatar/takes/score';
import type { TakeMeta } from '../../src/app/tree/face-avatar/takes/take-file';
import { planOf, type TakePlan } from '../../src/app/tree/face-avatar/takes/take-plan';
import { collectTakes } from './collect';
import { readTake } from './read-take';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CODE_DIR = 'src/app/tree/face-avatar';
/** The last commit of round 2: what every later change has to beat. */
const ROUND_2 = '16af1bd0c';
/** Under this the recording says more about the camera than about the avatar. */
const ENOUGH_FPS = 24;
const FALSE_OVER = 0.2;

interface Take { file: string; meta: TakeMeta; plan: TakePlan; readings: TakeReadings }
interface Version { name: string; code: FaceCode }
interface Way { name: string; setupFor: (code: FaceCode) => Setup }

async function loadCode(dir: string): Promise<FaceCode> {
  const from = (file: string) => import(pathToFileURL(path.join(dir, `${file}.ts`)).href);
  const [loop, signal, pose, points] = await Promise.all(['face-loop', 'signal', 'pose', 'point-signals'].map(from));
  const personal = existsSync(path.join(dir, 'personal.ts')) ? await from('personal') : undefined;
  const effect = existsSync(path.join(dir, 'head-effect.ts')) ? await from('head-effect') : undefined;
  return { loop, signal, pose, points, personal, effect } as FaceCode;
}

/** An earlier version's own code, bugs included, unpacked next to nothing else. */
async function loadCommit(ref: string, into: string): Promise<FaceCode> {
  let packed: Buffer;
  try {
    packed = execFileSync('git', ['-C', ROOT, 'archive', ref, CODE_DIR], { maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    throw new Error(`Commit ${ref} with ${CODE_DIR} was not found. Name another one with --against <commit>, or use --against none.`);
  }
  execFileSync('tar', ['-x', '-C', into], { input: packed });
  writeFileSync(path.join(into, 'package.json'), '{"type":"module"}');
  return loadCode(path.join(into, CODE_DIR));
}

const n2 = (v: number | null) => (v === null ? '   -' : v.toFixed(2).padStart(4));
const ms = (v: number | null) => (v === null ? '  -' : `${Math.round(v)}`.padStart(3));

/** The avatar waits 0.7 s before it lets go and then needs about half a second: a shorter absence proves nothing. */
const LONG_ENOUGH_MS = 2000;

function describe(s: PromptScore): string[] {
  const unseen = s.unseen > 0.05 && s.kind !== 'away' ? `  (face not seen ${Math.round(s.unseen * 100)}% of the time)` : '';
  const id = s.id.padEnd(17);
  switch (s.kind) {
    case 'hold': {
      const f = s.falseMost;
      const wrong = f && f.rise > FALSE_OVER ? `  FALSE ${f.name} ${n2(f.rise)}` : '';
      if (!s.asks.length) return [`${id}${'(nothing the reader has a name for)'.padEnd(64)}${wrong}${unseen}`];
      return s.asks.map((a, i) => `${i ? ' '.repeat(17) : id}${a.name.padEnd(18)}before ${n2(a.before)}  held ${n2(a.held)}  peak ${n2(a.peak)}  delay ${ms(a.delayMs)}`
        + `${a.missed ? '  MISSED' : ''}${a.wrongSide ? `  WRONG SIDE ${n2(a.other)}` : ''}${i ? '' : wrong + unseen}`);
    }
    case 'head': {
      const worst = [s.brow, s.rest].map((r) => (r ? `${r.name} ${n2(r.rise)}` : '-')).join(', ');
      return [`${id}reached ${s.angle.pitch.toFixed(0)}° up/down, ${s.angle.yaw.toFixed(0)}° turn, ${s.angle.roll.toFixed(0)}° tilt, ${s.angle.depth.toFixed(2)}x closer; largest false: ${worst}${unseen}`];
    }
    case 'blinks': return [`${id}${s.drawn} of ${s.seen} blinks drawn${unseen}`];
    case 'talk': return [`${id}jaw kept ${n2(s.jaw)}, ${ms(s.delayMs)} ms late; least kept: ${s.least ? `${s.least.name} ${n2(s.least.kept)}` : '-'}${unseen}`];
    case 'away': {
      const rest = s.leftWith <= AT_REST ? 'left without an expression, so letting go was not tested'
        : s.restAfterMs === null ? `left with ${n2(s.leftWith)}, ${s.emptyMs < LONG_ENOUGH_MS ? 'back too soon to tell whether it comes to rest' : 'NEVER came to rest'}` : `left with ${n2(s.leftWith)}, at rest after ${ms(s.restAfterMs)} ms`;
      return [s.emptyMs ? `${id}away ${(s.emptyMs / 1000).toFixed(1)} s; ${rest}; "nobody in view": ${s.saidNobody ? 'yes' : 'NO'}` : `${id}never left the picture`];
    }
  }
}

/** One line per version and setup, so two versions can be held against each other at a glance. */
function total(scores: PromptScore[]): string {
  const holds = scores.flatMap((s) => (s.kind === 'hold' ? [s] : []));
  const asks = holds.flatMap((s) => s.asks);
  const heads = scores.flatMap((s) => (s.kind === 'head' ? [s.brow?.rise ?? 0, s.rest?.rise ?? 0] : []));
  const delays = asks.flatMap((a) => (a.delayMs === null ? [] : [a.delayMs])).sort((a, b) => a - b);
  return `missed ${asks.filter((a) => a.missed).length} of ${asks.length} (from the resting face ${asks.filter((a) => a.missedFromRest).length}), wrong side ${asks.filter((a) => a.wrongSide).length}, `
    + `false ${holds.filter((s) => (s.falseMost?.rise ?? 0) > FALSE_OVER).length} of ${holds.length} prompts, `
    + `middle delay ${ms(delays[Math.floor(delays.length / 2)] ?? null)} ms, largest false on head movement ${n2(heads.length ? Math.max(...heads) : null)}`;
}

/** The same input and the same code must print the same letters: a quick way to see that nothing drifted. */
const printOf = (scores: PromptScore[]) => createHash('sha256').update(JSON.stringify(scores)).digest('hex').slice(0, 10);

function showCamera(t: Take): void {
  const r = cameraRate(t.readings.frames.map((f) => f.t));
  const { camera, before } = t.meta;
  console.log(`\n${t.plan.label}: ${path.basename(t.file)}`);
  console.log(`  camera ${r.perSecond.toFixed(1)} a second, worst second ${r.worstSecond}, longest gap ${Math.round(r.longestGapMs)} ms; ${camera.width} x ${camera.height}; ${t.meta.device}`);
  console.log(`  on the page just before: camera ${before.camera}/s, readings ${before.readings}/s, drawing ${before.frames}/s`);
  if (r.perSecond < ENOUGH_FPS) console.log(`  NOT ENOUGH: under ${ENOUGH_FPS} frames a second. Record this one again before relying on it.`);
}

function newest(files: string[]): string[] {
  const latest = new Map<string, string>();
  // Without the ending, "-2" of the same second sorts after the first one, as it was saved after it.
  const stem = (f: string) => path.basename(f, '.facetake');
  for (const f of [...files].sort((a, b) => (stem(a) < stem(b) ? -1 : 1))) latest.set(path.basename(f).replace(/-\d{8}-\d{6}.*$/, ''), f);
  return [...latest.values()];
}

async function main(): Promise<void> {
  const { values: opt, positionals } = parseArgs({
    allowPositionals: true,
    options: { against: { type: 'string', default: ROUND_2 }, rate: { type: 'string' }, fresh: { type: 'boolean', default: false } },
  });
  const rate = opt.rate === undefined ? Infinity : Number(opt.rate);
  if (!(rate > 0)) throw new Error('--rate needs a number of readings a second.');

  let files = positionals;
  if (!files.length) {
    const { folder, takes, notes } = await collectTakes();
    for (const n of notes) console.log(n);
    console.log(`Recordings are kept in ${folder}`);
    files = newest(takes);
  }
  if (!files.length) throw new Error('No recordings found.');

  const takes: Take[] = [];
  for (const file of files) {
    const { meta, readings } = await readTake(path.resolve(file), { fresh: opt.fresh });
    const plan = planOf(meta.take);
    if (!plan) throw new Error(`${file}: unknown kind of recording "${meta.take}".`);
    const missing = plan.prompts.filter((p) => !meta.marks.some((m) => m.id === p.id)).map((p) => p.id);
    if (missing.length) throw new Error(`${file}: no times for ${missing.join(', ')}. An incomplete recording cannot be scored.`);
    const take = { file, meta, plan, readings };
    showCamera(take);
    takes.push(take);
  }

  const scratch = mkdtempSync(path.join(tmpdir(), 'face-score-'));
  try {
    const versions: Version[] = [{ name: 'now', code: await loadCode(path.join(ROOT, CODE_DIR)) }];
    if (opt.against !== 'none') versions.push({ name: opt.against === ROUND_2 ? 'round 2' : opt.against, code: await loadCommit(opt.against, scratch) });

    const taught = (t: Take, name: 'rest' | 'biggest') => (code: FaceCode) => learnSetup(t.readings, t.meta.marks, t.plan.prompts, code, name);
    for (const take of takes) {
      // Another device has another camera, light and place: what was learned there says nothing here.
      const learnFrom = (id: string) => takes.find((t) => t.meta.take === id && t.meta.device === take.meta.device);
      const one = learnFrom('take-1'), pull = learnFrom('pull-faces');
      // Never learned from the take it is scored on.
      const ways: Way[] = [{ name: 'no setup', setupFor: (code) => learnSetup(take.readings, [], [], code, 'none') }];
      if (one && one !== take) ways.push({ name: 'resting face', setupFor: taught(one, 'rest') }, { name: 'biggest movements', setupFor: taught(one, 'biggest') });
      if (pull && pull !== take) ways.push({ name: '20 s of pulling faces', setupFor: taught(pull, 'biggest') });

      const totals: string[] = [];
      for (const way of ways) for (const v of versions) {
        const scores = scoreTake(take.plan.prompts, take.meta.marks, play(take.readings, v.code, way.setupFor(v.code), rate));
        console.log(`\n== ${take.plan.label}, ${way.name}, ${v.name}${Number.isFinite(rate) ? `, ${rate} readings a second` : ''} ==`);
        for (const line of scores.flatMap(describe)) console.log(line);
        totals.push(`  ${way.name.padEnd(22)}${v.name.padEnd(10)}${total(scores)}  [${printOf(scores)}]`);
      }
      if (take.plan.prompts.some((p) => p.kind === 'tip')) console.log('\nTips have no pause before them, so "before" is the resting face at the start.');
      console.log(`\n${take.plan.label}, all together:`);
      for (const line of totals) console.log(line);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
