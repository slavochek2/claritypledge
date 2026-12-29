/**
 * @file push-messages.ts
 * @description P1945 D12: puts the words of push notifications into the catalogs. The server writes them
 * (supabase/functions/_shared/push-words.ts holds the same English; a test compares the two); the app does not import this.
 */
import { defineMessage } from '@lingui/core/macro';

export const PUSH_MESSAGES = {
  ringTitle: defineMessage({ message: '{name} is calling you', comment: 'Phone notification. {name}: who is calling' }),
  ringBody: defineMessage({ message: 'Open ClarityPledge to answer', comment: 'Phone notification' }),
  missedTitle: defineMessage({ message: 'Missed call from {name}', comment: 'Phone notification. {name}: who called' }),
  answeredTitle: defineMessage({ message: 'Answered on another device', comment: 'Phone notification' }),
  declinedTitle: defineMessage({ message: 'Call declined', comment: 'Phone notification' }),
  endedTitle: defineMessage({ message: 'Call ended', comment: 'Phone notification' }),
  firstContactBody: defineMessage({ message: 'Sent you a first message', comment: 'Phone notification, under the name of the sender' }),
  more: defineMessage({ message: '{words} (+{n} more)', comment: 'Phone notification. {words}: the latest message; {n}: how many other new messages. No plural forms here.' }),
  groupFallback: defineMessage({ message: 'your group', comment: 'Phone notification, after a name: "Ana · your group"' }),
  eventFallback: defineMessage({ message: 'your event', comment: 'Phone notification, after a name: "Ana · your event"' }),
  voice: defineMessage({ message: 'Voice message' }),
  sharedPoint: defineMessage({ message: 'Shared a point', comment: 'Phone notification, under the name of the sender' }),
  sharedStory: defineMessage({ message: 'Shared a story', comment: 'Phone notification, under the name of the sender' }),
  sentMessage: defineMessage({ message: 'Sent a message', comment: 'Phone notification, under the name of the sender' }),
  someone: defineMessage({ message: 'Someone' }),
  member: defineMessage({ message: 'A member', comment: 'Stands in for a name we do not show' }),
};
