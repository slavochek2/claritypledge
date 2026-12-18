/**
 * @file avatars.tsx
 * @description Three SVG avatars (Face, Fox, Blob) drawn from an Expression. viewBox 0 0 200 200. No labels, no emotion words.
 */
import type { ReactNode } from 'react';
import type { Expression } from './expression';
import { clamp } from './signal';

export type AvatarProps = { e: Expression };

const INK = '#3b2f2a';

/** Subtle parallax: roll around the centre, yaw and pitch as a small shift. */
function Pose({ e, children }: { e: Expression; children: ReactNode }) {
  return <g transform={`translate(${e.yaw * 0.8} ${e.pitch * 0.6}) rotate(${e.roll} 100 100)`}>{children}</g>;
}

interface EyeProps { cx: number; cy: number; open: number; rx?: number; ry?: number; pupil?: boolean }
function Eye({ cx, cy, open, rx = 11, ry = 9, pupil = true }: EyeProps) {
  const h = Math.max(0.6, ry * clamp(open, 0, 1.3));
  return (
    <g>
      <ellipse cx={cx} cy={cy} rx={rx} ry={h} fill={pupil ? '#fff' : INK} stroke={INK} strokeWidth={1.5} />
      {pupil && h > 2 && <ellipse cx={cx} cy={cy} rx={Math.min(5, rx * 0.45)} ry={Math.min(5, h * 0.8)} fill={INK} />}
    </g>
  );
}

/** A brow line. `inner` is the end toward the nose, which dips with browDown (angled inward). */
function Brow({ outerX, innerX, y, up, down, width = 3.5 }: { outerX: number; innerX: number; y: number; up: number; down: number; width?: number }) {
  const base = y - 10 * up + 6 * down;
  return <line x1={outerX} y1={base - 2 * down} x2={innerX} y2={base + 5 * down} stroke={INK} strokeWidth={width} strokeLinecap="round" />;
}

interface MouthProps { e: Expression; cx?: number; y: number; halfW: number; maxOpen?: number }
/** Quadratic-curve mouth: corners lift with smile, drop with frown; jaw opens it; pucker narrows;
 * press pulls in its own corner and thins the line. */
function Mouth({ e, cx = 100, y, halfW, maxOpen = 26 }: MouthProps) {
  const w = halfW * (1 - 0.4 * clamp(e.pucker, 0, 1));
  const lx = cx - w * (1 - 0.2 * e.pressL), rx = cx + w * (1 - 0.2 * e.pressR);
  const ly = y - 14 * e.smileL + 10 * e.frownL;
  const ry = y - 14 * e.smileR + 10 * e.frownR;
  const mid = (ly + ry) / 2 + 1;
  const open = maxOpen * clamp(e.jawOpen, 0, 1);
  const stroke = 4 - 1.25 * (e.pressL + e.pressR);
  const upper = `M ${lx} ${ly} Q ${cx} ${mid} ${rx} ${ry}`;
  if (open < 1.5) return <path d={upper} fill="none" stroke={INK} strokeWidth={stroke} strokeLinecap="round" />;
  return (
    <g>
      <path d={`${upper} Q ${cx} ${mid + 2 * open} ${lx} ${ly} Z`} fill="#4a1d22" stroke={INK} strokeWidth={stroke} strokeLinejoin="round" />
    </g>
  );
}

function Cheeks({ e, y, dx }: { e: Expression; y: number; dx: number }) {
  const puff = clamp(e.cheekPuff, 0, 1);
  return (
    <g>
      <circle cx={100 - dx} cy={y} r={9 + 8 * puff} fill="#f08a8a" opacity={0.12 + 0.5 * clamp(e.smileL, 0, 1)} />
      <circle cx={100 + dx} cy={y} r={9 + 8 * puff} fill="#f08a8a" opacity={0.12 + 0.5 * clamp(e.smileR, 0, 1)} />
    </g>
  );
}

export function FaceAvatar({ e }: AvatarProps) {
  return (
    <svg viewBox="0 0 200 200" role="img" aria-label="Face avatar" className="h-full w-full">
      <Pose e={e}>
        <circle cx={100} cy={100} r={85} fill="#F2D3B3" stroke="#8a6a50" strokeWidth={3} />
        <Cheeks e={e} y={122} dx={48} />
        <Brow outerX={52} innerX={86} y={66} up={Math.max(e.browUpL, 0)} down={e.browDownL} />
        <Brow outerX={148} innerX={114} y={66} up={Math.max(e.browUpR, 0)} down={e.browDownR} />
        <Eye cx={70} cy={88} open={e.eyeOpenL} />
        <Eye cx={130} cy={88} open={e.eyeOpenR} />
        <Mouth e={e} y={140} halfW={30} />
      </Pose>
    </svg>
  );
}

export function FoxAvatar({ e }: AvatarProps) {
  const earL = -8 * clamp(e.browUpL, 0, 1);
  const earR = 8 * clamp(e.browUpR, 0, 1);
  return (
    <svg viewBox="0 0 200 200" role="img" aria-label="Fox avatar" className="h-full w-full">
      <Pose e={e}>
        <g transform={`rotate(${earL} 52 62)`}><polygon points="30,70 36,12 86,50" fill="#E8873A" stroke="#8a4a1c" strokeWidth={3} strokeLinejoin="round" /></g>
        <g transform={`rotate(${earR} 148 62)`}><polygon points="170,70 164,12 114,50" fill="#E8873A" stroke="#8a4a1c" strokeWidth={3} strokeLinejoin="round" /></g>
        <path d="M24,78 Q100,36 176,78 Q170,130 100,186 Q30,130 24,78 Z" fill="#E8873A" stroke="#8a4a1c" strokeWidth={3} strokeLinejoin="round" />
        <path d="M60,128 Q100,100 140,128 Q130,176 100,184 Q70,176 60,128 Z" fill="#fff6ea" />
        <Cheeks e={e} y={118} dx={44} />
        <Brow outerX={52} innerX={84} y={70} up={Math.max(e.browUpL, 0)} down={e.browDownL} />
        <Brow outerX={148} innerX={116} y={70} up={Math.max(e.browUpR, 0)} down={e.browDownR} />
        <Eye cx={68} cy={92} open={e.eyeOpenL} rx={10} ry={8} />
        <Eye cx={132} cy={92} open={e.eyeOpenR} rx={10} ry={8} />
        <ellipse cx={100} cy={132} rx={9} ry={6} fill={INK} />
        <Mouth e={e} y={152} halfW={22} maxOpen={22} />
      </Pose>
    </svg>
  );
}

export function BlobAvatar({ e }: AvatarProps) {
  const smile = (clamp(e.smileL, 0, 1) + clamp(e.smileR, 0, 1)) / 2;
  const sx = 1 + 0.12 * smile;
  const sy = 1 + 0.15 * clamp(e.jawOpen, 0, 1);
  const arc = (outerX: number, innerX: number, up: number, down: number) => {
    const y = 66 - 10 * up + 6 * down;
    return <path d={`M ${outerX} ${y} Q ${(outerX + innerX) / 2} ${y - 7 + 9 * down} ${innerX} ${y + 5 * down}`} fill="none" stroke={INK} strokeWidth={3} strokeLinecap="round" />;
  };
  return (
    <svg viewBox="0 0 200 200" role="img" aria-label="Blob avatar" className="h-full w-full">
      <Pose e={e}>
        <g transform={`translate(100 105) scale(${sx} ${sy}) translate(-100 -105)`}>
          <path d="M100,25 C150,22 185,60 180,110 C176,160 140,182 100,180 C58,182 22,158 20,108 C18,60 52,28 100,25 Z" fill="#5B9BE6" stroke="#2F6DB5" strokeWidth={3} />
          <Cheeks e={e} y={125} dx={48} />
        </g>
        {arc(56, 84, Math.max(e.browUpL, 0), e.browDownL)}
        {arc(144, 116, Math.max(e.browUpR, 0), e.browDownR)}
        <Eye cx={72} cy={90} open={e.eyeOpenL} rx={7} ry={7} pupil={false} />
        <Eye cx={128} cy={90} open={e.eyeOpenR} rx={7} ry={7} pupil={false} />
        <Mouth e={e} y={135} halfW={24} maxOpen={24} />
      </Pose>
    </svg>
  );
}
