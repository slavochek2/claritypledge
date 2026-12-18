/**
 * @file take-plan.ts
 * @description The five test recordings: which prompts, in which order, for how long, and for each prompt what it asks
 * for and what naturally comes along. The page shows them; the scorer on the Mac judges a recording by them, by id.
 */
import { TONGUE as TONGUE_OUT } from '../movements';
import type { GuidedStep } from '../use-guided-steps';

/** `hold`: hold one movement. `tip`: the same without a pause before it. `head`: a still face while the head moves. */
export type PromptKind = 'rest' | 'hold' | 'tip' | 'blinks' | 'head' | 'talk' | 'away' | 'back';

export interface TakePrompt extends GuidedStep {
  kind: PromptKind;
  instruction: string;
  /** Prompts about one side of the face point at it. */
  side?: 'left' | 'right';
  /** Movements this prompt asks for; each is judged on its own. Empty: nothing the reader has a name for. */
  asks: string[];
  /** Movements that come along on most faces, so they are not counted as false. Never the other side of a one-sided ask. */
  along: string[];
  /** Round 2's "my biggest movements" targets this prompt can teach. */
  teaches: string[];
}

const L = 'Left', R = 'Right';
const both = (...stems: string[]) => stems.flatMap((s) => [`${s}${L}`, `${s}${R}`]);
const on = (side: string, ...stems: string[]) => stems.map((s) => `${s}${side}`);

const IGNORE_MS = 700;
type Extra = Partial<Pick<TakePrompt, 'side' | 'along' | 'teaches' | 'readMs' | 'holdMs'>>;
const prompt = (id: string, kind: PromptKind, instruction: string, asks: string[], x: Extra = {}): TakePrompt => ({
  id, kind, instruction, asks, along: [], teaches: [], readMs: kind === 'tip' ? 0 : 2000, holdMs: 2500, ignoreMs: IGNORE_MS, ...x,
});

const REST = prompt('rest', 'rest', 'Relax your face and look at the camera', [], { readMs: 3000, holdMs: 4000 });

const BROWS_DOWN = { along: both('eyeSquint', 'noseSneer', 'cheekSquint') };
const NOSE = { along: [...both('browDown', 'eyeSquint', 'cheekSquint', 'mouthUpperUp', 'mouthSmile'), 'mouthShrugUpper'] };
const LIP_CORNERS = [...both('mouthDimple', 'mouthStretch', 'mouthUpperUp', 'mouthLowerDown'), 'jawOpen'];
const SQUEEZED_SMILE = [...LIP_CORNERS, ...both('cheekSquint', 'eyeSquint', 'noseSneer')];
const SMILE_TARGETS = both('mouthSmile', 'mouthDimple', 'mouthStretch');
const squeeze = (side: 'left' | 'right', kind: 'hold' | 'tip') => {
  const s = side === 'left' ? L : R;
  return prompt(`squeeze${s}`, kind, `Squeeze your ${side} eye as hard as you can`, [`eyeSquint${s}`], {
    side, teaches: on(s, 'eyeSquint', 'cheekSquint'),
    along: on(s, 'cheekSquint', 'browDown', 'noseSneer', 'mouthSmile', 'mouthUpperUp', 'mouthDimple', 'mouthStretch', 'mouth'),
  });
};
const cheek = (side: 'left' | 'right') => {
  const s = side === 'left' ? L : R;
  return prompt(`cheek${s}`, 'hold', `Raise your ${side} cheek`, [`cheekSquint${s}`], {
    side, along: on(s, 'eyeSquint', 'noseSneer', 'mouthSmile', 'mouthUpperUp', 'mouthDimple', 'mouthStretch', 'mouth'),
  });
};
const closed = (side: 'left' | 'right') => {
  const s = side === 'left' ? L : R;
  return prompt(`closed${s}`, 'hold', `Close your ${side} eye, gently`, [`eyeBlink${s}`], { side, along: on(s, 'eyeSquint', 'cheekSquint', 'browDown') });
};
const head = (id: string, instruction: string) => prompt(id, 'head', instruction, [], { holdMs: 5000 });

const browsDown = prompt('browsDown', 'hold', 'Pull both brows down', both('browDown'), BROWS_DOWN);
const nose = prompt('nose', 'hold', 'Wrinkle your nose', both('noseSneer'), NOSE);
/** Opening the mouth for it is no mistake. */
const TONGUE = { along: ['jawOpen', 'mouthFunnel', 'mouthPucker', 'mouthRollLower', 'mouthShrugLower', 'mouthClose', ...both('mouthLowerDown', 'mouthUpperUp')] };
const tongue = prompt('tongue', 'hold', 'Stick your tongue out', [TONGUE_OUT], TONGUE);
const browsDownNodding = prompt('browsDownNodding', 'hold', 'Brows down, and keep nodding slowly', both('browDown'), { ...BROWS_DOWN, holdMs: 5000 });
const fastWords = prompt('fastWords', 'talk', 'Say "baby, maybe, pepper" fast, again and again', [], { holdMs: 6000 });

const FULL: TakePrompt[] = [
  REST,
  browsDown,
  prompt('innerBrowsUp', 'hold', 'Raise the inner ends of both brows', ['browInnerUp'], { along: both('browOuterUp', 'eyeWide') }),
  nose,
  cheek('left'), cheek('right'),
  prompt('puff', 'hold', 'Puff out your cheeks', ['cheekPuff'], {
    along: [...both('mouthPress'), 'mouthClose', 'mouthPucker', 'mouthFunnel', 'mouthRollUpper', 'mouthRollLower', 'mouthShrugUpper', 'mouthShrugLower'],
  }),
  squeeze('left', 'hold'), squeeze('right', 'hold'),
  closed('left'), closed('right'),
  // The eyes are left out of `along` on purpose: this prompt shows whether a smile is drawn as a squint.
  prompt('smile', 'hold', 'Smile, but keep your eyes relaxed', both('mouthSmile'), { along: LIP_CORNERS }),
  tongue,
  prompt('browsUpMouthWide', 'hold', 'Brows as high as they go, mouth wide open', ['browInnerUp', ...both('browOuterUp'), 'jawOpen'], {
    along: [...both('eyeWide', 'mouthStretch', 'mouthLowerDown', 'mouthUpperUp', 'mouthFrown'), 'mouthFunnel'],
    teaches: ['browInnerUp', ...both('browOuterUp', 'eyeWide'), 'jawOpen'],
  }),
  prompt('noseBrowsDown', 'hold', 'Wrinkle your nose and pull your brows down hard', both('noseSneer', 'browDown'), {
    along: NOSE.along.filter((n) => !n.startsWith('browDown')), teaches: both('noseSneer', 'browDown', 'mouthUpperUp'),
  }),
  prompt('widestSmile', 'hold', 'Your widest smile', both('mouthSmile'), { along: SQUEEZED_SMILE, teaches: SMILE_TARGETS }),
  prompt('pucker', 'hold', 'Pucker your lips hard', ['mouthPucker'], {
    along: [...both('mouthPress'), 'mouthFunnel', 'mouthClose', 'mouthRollUpper', 'mouthRollLower', 'mouthShrugUpper', 'mouthShrugLower', 'jawOpen'],
    teaches: ['mouthPucker', 'mouthFunnel'],
  }),
  prompt('blinks', 'blinks', 'Blink normally a few times', [], { holdMs: 5000 }),
  head('nod', 'Keep your face still and nod slowly'),
  head('turn', 'Face still: turn slowly left and right'),
  head('tilt', 'Face still: tilt your head to each side'),
  head('lean', 'Face still: lean closer, then back'),
  browsDownNodding,
  fastWords,
  prompt('talk', 'talk', 'Talk normally, about anything', [], { holdMs: 30000 }),
  // With a smile: a face that is already at rest would not show whether the avatar lets go of it.
  prompt('away', 'away', 'Smile and move out of the picture, smiling', [], { holdMs: 5000 }),
  prompt('back', 'back', 'Come back and relax', [], { readMs: 0, holdMs: 4000 }),
];

const SHORT: TakePrompt[] = [
  REST, browsDown, nose, squeeze('left', 'hold'), squeeze('right', 'hold'),
  prompt('widestSmile', 'hold', 'Your widest smile', both('mouthSmile'), { along: SQUEEZED_SMILE, teaches: SMILE_TARGETS }),
  tongue, browsDownNodding, fastWords,
];

/** As a user's 20-second setup would ask: no pauses, both eyes (the stronger side sets the range of the pair). */
const PULL_FACES: TakePrompt[] = [
  REST,
  prompt('browsUp', 'tip', 'Brows up!', ['browInnerUp', ...both('browOuterUp')], { along: both('eyeWide'), teaches: ['browInnerUp', ...both('browOuterUp', 'eyeWide')] }),
  prompt('browsDown', 'tip', 'Brows down!', both('browDown'), { ...BROWS_DOWN, teaches: both('browDown') }),
  prompt('nose', 'tip', 'Scrunch your nose!', both('noseSneer'), { ...NOSE, teaches: both('noseSneer', 'mouthUpperUp') }),
  squeeze('left', 'tip'), squeeze('right', 'tip'),
  prompt('widestSmile', 'tip', 'Big grin!', both('mouthSmile'), { along: SQUEEZED_SMILE, teaches: SMILE_TARGETS }),
  prompt('tongue', 'tip', 'Tongue out!', [TONGUE_OUT], TONGUE),
  prompt('nod', 'tip', 'Nod!', []),
];

export type TakeId = 'pull-faces' | 'take-1' | 'take-2' | 'no-glasses' | 'dim-light';
export interface TakePlan { id: TakeId; label: string; before: string; prompts: TakePrompt[] }

export const TAKES: TakePlan[] = [
  { id: 'pull-faces', label: 'Pull faces', before: 'Glasses on. This short one is also the trial.', prompts: PULL_FACES },
  { id: 'take-1', label: 'Take 1', before: 'Glasses on, normal light.', prompts: FULL },
  { id: 'take-2', label: 'Take 2', before: 'Glasses on, the same once more.', prompts: FULL },
  { id: 'no-glasses', label: 'No glasses', before: 'Take your glasses off.', prompts: SHORT },
  { id: 'dim-light', label: 'Dim light', before: 'Glasses on, light turned down.', prompts: SHORT },
];

export const planOf = (id: string): TakePlan | undefined => TAKES.find((t) => t.id === id);
export const lengthMs = (t: TakePlan): number => t.prompts.reduce((ms, p) => ms + p.readMs + p.holdMs, 0);
