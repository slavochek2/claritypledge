/**
 * @file avatar-list.ts
 * @description The avatar picker list, kept apart from avatars.tsx so that file exports components only.
 */
import type { ReactNode } from 'react';
import { BlobAvatar, FaceAvatar, FoxAvatar, type AvatarProps } from './avatars';
import { CHARACTERS, type CharacterId } from './head3d/characters';

export type DrawingId = 'face' | 'fox' | 'blob';
export type AvatarId = DrawingId | CharacterId;

export const DRAWINGS: { id: DrawingId; label: string; Component: (p: AvatarProps) => ReactNode }[] = [
  { id: 'face', label: 'Face', Component: FaceAvatar },
  { id: 'fox', label: 'Fox', Component: FoxAvatar },
  { id: 'blob', label: 'Blob', Component: BlobAvatar },
];

const ORDER: CharacterId[] = ['bear', 'cat', 'dragon', 'raccoon', 'boy', 'human', 'snegurochka', 'dedMoroz', 'brownBear', 'hare'];
export const CHARACTER_LIST = ORDER.map((id) => ({ id, label: CHARACTERS[id].label }));

export const isCharacter = (id: AvatarId): id is CharacterId => id in CHARACTERS;

export const FIRST_CHARACTER: AvatarId = 'bear';
export const FIRST_DRAWING: AvatarId = 'face';
