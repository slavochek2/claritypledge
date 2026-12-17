/**
 * @file AvatarView.tsx
 * @description Renders only the active avatar and re-renders per frame from the expression store, so the page does not.
 */
import { useSyncExternalStore } from 'react';
import { FaceAvatar } from './avatars';
import { AVATARS, type AvatarId } from './avatar-list';
import { NEUTRAL } from './expression';
import type { ExpressionStore } from './expression-store';

export function AvatarView({ store, avatar, live }: { store: ExpressionStore; avatar: AvatarId; live: boolean }) {
  const expr = useSyncExternalStore(store.subscribe, store.get);
  const Active = AVATARS.find((a) => a.id === avatar)?.Component ?? FaceAvatar;
  return <Active e={live ? expr : NEUTRAL} />;
}
