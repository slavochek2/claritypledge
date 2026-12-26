/** @file PersonFace.tsx @description P1908: the small picture of a person in the breakout rooms panel. */
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import type { RoomPerson } from './use-breakout-people';

export function PersonFace({ person }: { person: RoomPerson }) {
  return <GravatarAvatar name={person.name} photoUrl={person.avatarUrl ?? undefined} avatarColor={person.avatarColor ?? undefined} isPledger={person.hasPledged} size="sm" showRing={false} />;
}
