/**
 * @file movements.ts
 * @description The 51 movement scores the face reader returns, grouped by face area with left and right side by side.
 * Names are the reader's own; "Left" is the person's own left. Labels are anatomical, never emotions.
 */

export type Blend = Record<string, number>;

export interface MovementRow { label: string; left?: string; right?: string; single?: string }
export interface MovementGroup { label: string; rows: MovementRow[] }

const pair = (label: string, stem: string): MovementRow => ({ label, left: `${stem}Left`, right: `${stem}Right` });
const one = (label: string, single: string): MovementRow => ({ label, single });

export const MOVEMENT_GROUPS: MovementGroup[] = [
  { label: 'Brows', rows: [pair('Brow down', 'browDown'), pair('Outer brow up', 'browOuterUp'), one('Inner brows up', 'browInnerUp')] },
  { label: 'Eyes', rows: [pair('Closed', 'eyeBlink'), pair('Squint', 'eyeSquint'), pair('Wide', 'eyeWide')] },
  {
    label: 'Eye direction',
    rows: [pair('Look up', 'eyeLookUp'), pair('Look down', 'eyeLookDown'), pair('Look in', 'eyeLookIn'), pair('Look out', 'eyeLookOut')],
  },
  { label: 'Cheeks and nose', rows: [pair('Cheek raised', 'cheekSquint'), pair('Nose wrinkle', 'noseSneer'), one('Cheeks puffed', 'cheekPuff')] },
  {
    label: 'Lips',
    rows: [
      pair('Corner up', 'mouthSmile'), pair('Corner down', 'mouthFrown'), pair('Dimple', 'mouthDimple'), pair('Stretch', 'mouthStretch'),
      pair('Pressed', 'mouthPress'), pair('Upper lip up', 'mouthUpperUp'), pair('Lower lip down', 'mouthLowerDown'),
      { label: 'Mouth sideways', left: 'mouthLeft', right: 'mouthRight' },
      one('Puckered', 'mouthPucker'), one('Funnelled', 'mouthFunnel'), one('Lips closed', 'mouthClose'),
      one('Upper lip rolled in', 'mouthRollUpper'), one('Lower lip rolled in', 'mouthRollLower'),
      one('Upper lip shrug', 'mouthShrugUpper'), one('Lower lip shrug', 'mouthShrugLower'),
    ],
  },
  { label: 'Jaw', rows: [one('Open', 'jawOpen'), one('Forward', 'jawForward'), { label: 'Jaw sideways', left: 'jawLeft', right: 'jawRight' }] },
];

const namesOf = (r: MovementRow) => [r.left, r.right, r.single].filter((n): n is string => n !== undefined);

/** All 51 names, each exactly once. */
export const MOVEMENTS: string[] = MOVEMENT_GROUPS.flatMap((g) => g.rows.flatMap(namesOf));

/** Not one of the reader's scores: read from the picture around the mouth (round 3, item 26). */
export const TONGUE = 'tongueOut';
/** Everything an avatar can be asked to draw. */
export const DRAWN: string[] = [...MOVEMENTS, TONGUE];

/** The same movement on the other side of the face, or the opposite direction for jaw and mouth sideways. */
export function otherSide(name: string): string | null {
  if (name.endsWith('Left')) return `${name.slice(0, -4)}Right`;
  if (name.endsWith('Right')) return `${name.slice(0, -5)}Left`;
  return null;
}

/** Points signals travel next to the scores under a prefixed name, so calibration and range treat them alike. */
export const POINT_PREFIX = 'pt:';
export const pointName = (movement: string) => `${POINT_PREFIX}${movement}`;
export const POINT_MOVEMENTS = [
  'eyeSquintLeft', 'eyeSquintRight', 'noseSneerLeft', 'noseSneerRight', 'cheekSquintLeft', 'cheekSquintRight',
] as const;
