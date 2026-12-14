/**
 * @file chat-layer.tsx
 * @description The signed-in user's chat layer, above the route table: one chat subscription (P1512, so the Home
 * badge works on every page) and the tab's one room call that rides on it (P1711 D8), with its call bar shown on
 * every page while the call screen is minimised (drawn in the layout's slot; here only where a route has none), the call
 * screen and the incoming call (P1711 D21, D24).
 */
import type { ReactNode } from 'react';
import { ChatProvider } from '@/app/pages/chat/chat-provider';
import { CallBarFallback } from '@/app/components/calls/call-bar-slot';
import { CallScreen } from '@/app/components/calls/CallScreen';
import { CallFloatingWindowHost } from '@/app/components/calls/CallFloatingWindowHost';
import { CallAutoTranscribe } from '@/app/components/calls/CallAutoTranscribe';
import { IncomingCall } from '@/app/components/calls/IncomingCall';
import { MeetingWaitingWatcher } from '@/app/pages/chat/meeting/MeetingWaitingWatcher';
import { CallNotifyCard } from '@/app/pages/chat/call/CallNotifyCard';
import { StoreAppCallsCard } from '@/app/components/pwa/StoreAppCallsCard';
import { CallProvider } from './call-provider';
import { useTranscriptStopsWithCall } from './use-call-end-notices';

/** P1711 (founder, 2026-11-26): the transcript stops with the call, and both people are told. */
function CallEndNotices() {
  useTranscriptStopsWithCall();
  return null;
}

export function ChatLayer({ children }: { children: ReactNode }) {
  return (
    <ChatProvider>
      <CallProvider>
        <CallEndNotices />
        {/* P1711: joins and stops a call's transcript for this tab, with the screen open or minimised. */}
        <CallAutoTranscribe />
        <CallBarFallback />
        {children}
        {/* P1711 D21, D24: above every page (portals to the body): the call screen, and the incoming call above it. */}
        <CallScreen />
        {/* P1796: the floating call window, for the live call whether its screen is open or minimised. */}
        <CallFloatingWindowHost />
        {/* P1825: the host's waiting list for the whole meeting call, screen open, minimised or popped out. */}
        <MeetingWaitingWatcher />
        <IncomingCall />
        {/* P1770: after a connected call ends, the one question about call notifications. */}
        <CallNotifyCard />
        {/* P1849: inside the Android app, turns calls on at the first open, and says when they cannot ring. */}
        <StoreAppCallsCard />
      </CallProvider>
    </ChatProvider>
  );
}
