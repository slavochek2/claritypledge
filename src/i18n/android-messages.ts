/**
 * @file android-messages.ts
 * @description P1945 A10: puts the Android app's own words into the catalogs. The app reads them from its resources
 * (android/app/android/app/src/main/res/values/strings.xml holds the same English; a test compares the two), and
 * `npm run i18n:android` writes the other languages there. The page does not import this.
 */
import { defineMessage } from '@lingui/core/macro';

export const ANDROID_MESSAGES = {
  unreachable_title: defineMessage({ message: "Can't reach ClarityPledge", comment: 'Shown in place of the app when there is no connection' }),
  unreachable_body: defineMessage({ message: 'Check your connection and try again.' }),
  retry: defineMessage({ message: 'Retry' }),
  channel_calls: defineMessage({ message: 'Incoming calls', comment: "A kind of notification, in the phone's settings" }),
  channel_missed: defineMessage({ message: 'Missed calls', comment: "A kind of notification, in the phone's settings" }),
  channel_messages: defineMessage({ message: 'Messages', comment: "A kind of notification, in the phone's settings" }),
  channel_ongoing: defineMessage({ message: 'Call in progress', comment: "A kind of notification, in the phone's settings" }),
  channel_still_there: defineMessage({ message: 'Are you still there?', comment: "A kind of notification, in the phone's settings" }),
  still_there_title: defineMessage({ message: 'Are you still there?', comment: 'Phone notification to a person alone in a meeting' }),
  still_there_body: defineMessage({ message: 'You have been alone in this meeting for 20 minutes.', comment: 'Phone notification, under "Are you still there?"' }),
  incoming_voice: defineMessage({ message: 'is calling you…', comment: "On the ringing screen, under the caller's name" }),
  incoming_video: defineMessage({ message: 'Video call…', comment: "On the ringing screen, under the caller's name" }),
  incoming_from: defineMessage({ message: 'Incoming call from {name}' }),
  accept: defineMessage({ message: 'Accept', comment: 'Answer the call' }),
  decline: defineMessage({ message: 'Decline', comment: 'Refuse the call' }),
  missed_from: defineMessage({ message: 'Missed call from {name}', comment: 'Phone notification. {name}: who called' }),
  someone: defineMessage({ message: 'Someone', comment: 'In place of the name of a caller who has none: "Missed call from Someone"' }),
  answered_elsewhere: defineMessage({ message: 'Answered on another device', comment: 'Phone notification' }),
  ongoing_call: defineMessage({ message: 'ClarityPledge call in progress', comment: 'Phone notification while a call runs' }),
};
