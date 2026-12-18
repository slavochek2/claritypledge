/**
 * @file AvatarView.tsx
 * @description Renders only the active avatar. Flat drawings re-render per frame from the expression store, so the page
 * does not; 3D characters draw themselves from the same store.
 */
import { useSyncExternalStore } from 'react';
import { Avatar3D } from './Avatar3D';
import { FaceAvatar } from './avatars';
import { DRAWINGS, isCharacter, type AvatarId, type DrawingId } from './avatar-list';
import { NEUTRAL_FRAME, toExpression } from './expression';
import type { FrameStore } from './expression-store';
import { flatStyle } from './head3d/place';

function Drawing({ store, drawing, live }: { store: FrameStore; drawing: DrawingId; live: boolean }) {
  const frame = useSyncExternalStore(store.subscribe, store.get);
  const Active = DRAWINGS.find((a) => a.id === drawing)?.Component ?? FaceAvatar;
  const shown = live ? frame : NEUTRAL_FRAME;
  const style = flatStyle(shown);
  const drawn = <Active e={toExpression(shown)} />;
  // Only wrapped when the frame carries presence or place, so a frame without them is drawn exactly as before.
  return Object.keys(style).length ? <div className="h-full w-full" style={style}>{drawn}</div> : drawn;
}

export function AvatarView({ store, avatar, live, light }: { store: FrameStore; avatar: AvatarId; live: boolean; light: boolean }) {
  if (isCharacter(avatar)) return <Avatar3D store={store} character={avatar} live={live} light={light} />;
  return <Drawing store={store} drawing={avatar} live={live} />;
}
