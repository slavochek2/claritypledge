/**
 * @file avatar-list.ts
 * @description The avatar picker list, kept apart from avatars.tsx so that file exports components only.
 */
import type { ReactNode } from 'react';
import { BlobAvatar, FaceAvatar, FoxAvatar, type AvatarProps } from './avatars';

export type AvatarId = 'face' | 'fox' | 'blob';

export const AVATARS: { id: AvatarId; label: string; Component: (p: AvatarProps) => ReactNode }[] = [
  { id: 'face', label: 'Face', Component: FaceAvatar },
  { id: 'fox', label: 'Fox', Component: FoxAvatar },
  { id: 'blob', label: 'Blob', Component: BlobAvatar },
];
