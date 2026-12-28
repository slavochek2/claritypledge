/**
 * @file call-layer-overlays.tsx
 * @description P1587: the parts of the chat layer that draw over the page (the call screen, its floating window, the
 * incoming call, the meeting waiting list, the call cards) and the call's transcript joiner. They are loaded right
 * after the app opens, not with it, so opening the app does not wait for the call code. The providers they read
 * (ChatProvider, CallProvider) stay in the main file, so call state and the ring exist from the first render; this
 * file only draws them.
 * P1917: the call bar comes in this same file (call-bars-part.ts): a call that can be minimised always has its way back, and
 * answering a call never waits for a second download.
 */
import { CallScreen } from '@/app/components/calls/CallScreen';
import { CallFloatingWindowHost } from '@/app/components/calls/CallFloatingWindowHost';
import { AppCallWindow } from '@/app/components/calls/AppCallWindow';
import { CallAutoTranscribe } from '@/app/components/calls/CallAutoTranscribe';
import { BreakoutOverPages } from '@/app/components/calls/breakout/BreakoutLayer';
import { IncomingCall } from '@/app/components/calls/IncomingCall';
import { MeetingWaitingWatcher } from '@/app/pages/chat/meeting/MeetingWaitingWatcher';
import { CallNotifyCard } from '@/app/pages/chat/call/CallNotifyCard';
import { StoreAppCallsCard } from '@/app/components/pwa/StoreAppCallsCard';

export default function CallLayerOverlays() {
  return (
    <>
      {/* P1711: joins and stops a call's transcript for this tab, with the screen open or minimised. */}
      <CallAutoTranscribe />
      {/* P1711 D21, D24: above every page (portals to the body): the call screen, and the incoming call above it. */}
      <CallScreen />
      {/* P1796: the floating call window, for the live call whether its screen is open or minimised. */}
      <CallFloatingWindowHost />
      {/* P1910: the call in the Android app's own small window, after the person leaves the app. */}
      <AppCallWindow />
      {/* P1825: the host's waiting list for the whole meeting call, screen open, minimised or popped out. */}
      <MeetingWaitingWatcher />
      {/* P1908: breakout rooms: the invitation, the way back, a message written in a room. */}
      <BreakoutOverPages />
      <IncomingCall />
      {/* P1770: after a connected call ends, the one question about call notifications. */}
      <CallNotifyCard />
      {/* P1849: inside the Android app, turns calls on at the first open, and says when they cannot ring. */}
      <StoreAppCallsCard />
    </>
  );
}

export { default as CallBars } from '@/app/components/calls/call-bars';
