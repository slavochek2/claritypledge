/**
 * @file chat-layer.tsx
 * @description The signed-in user's chat layer, above the route table: one chat subscription (P1512, so the Home
 * badge works on every page) and the tab's one room call that rides on it (P1711 D8), with its call bar shown on
 * every page while the call screen is minimised (drawn in the layout's slot; here only where a route has none), the call
 * screen and the incoming call (P1711 D21, D24).
 */
import { useLanguage } from '@/i18n/use-language';
import type { ReactNode } from 'react';
import { ChatProvider } from '@/app/pages/chat/chat-provider';
import { CallBarFallback } from '@/app/components/calls/call-bar-slot';
import { useDeferredComponent } from '@/app/hooks/use-deferred-component';
import { CallProvider } from './call-provider';
import { useTranscriptStopsWithCall } from './use-call-end-notices';

/** P1711 (founder, 2026-11-26): the transcript stops with the call, and both people are told. */
function CallEndNotices() {
  useLanguage();
  useTranscriptStopsWithCall();
  return null;
}

/**
 * P1587: the call screen, incoming call and call cards load right after the app opens instead of with it (they were
 * about a sixth of the main file). The providers above stay in the main file, so the ring and call state exist from
 * the first render. Loading starts at once, not when the page goes quiet: a call can already be ringing.
 */
function DeferredCallOverlays() {
  useLanguage();
  const Overlays = useDeferredComponent(() => import('./call-layer-overlays'), { now: true });
  return Overlays ? <Overlays /> : null;
}

export function ChatLayer({ children }: { children: ReactNode }) {
  return (
    <ChatProvider>
      <CallProvider>
        <CallEndNotices />
        <CallBarFallback />
        {children}
        {/* P1711, P1796, P1825, P1770, P1849: the call screen, floating window, waiting list, incoming call, the call
            cards and the transcript joiner, drawn above every page (call-layer-overlays.tsx). */}
        <DeferredCallOverlays />
      </CallProvider>
    </ChatProvider>
  );
}
