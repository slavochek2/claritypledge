/**
 * P1631: Clarify on a whole chat. `clarifyChat(id)` starts the first draft (the chat-list row's Clarify); `clarifyChat(id, { draft: false })` only opens the thread
 * (New point, which waits for the owner's own words). Either way the Mirror opens beside THAT chat.
 */
import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { startClarifyChat } from '@/app/data/clarify-service';
import { pressClarify } from './clarify-press';
import { chatPath } from './chat-view-model';
import { askCallMirror, useClarifyKeepsCall } from '@/app/components/calls/use-call-mirror';

export function useClarifyChat(): (conversationId: string, opts?: { draft?: boolean }) => void {
  const navigate = useNavigate();
  const location = useLocation();
  const locationRef = useRef(location);
  locationRef.current = location;
  const inCallScreen = useClarifyKeepsCall();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  return useCallback((conversationId, { draft = true } = {}) => {
    const keep = inCallScreen.current;
    pressClarify({
      start: () => startClarifyChat(conversationId, { draft }),
      navigate, here: () => locationRef.current, alive: () => mounted.current,
      startedAt: locationRef.current.pathname,
      // P1711: New point in the call screen's panel keeps the page, so the call stays up (useClarifyKeepsCall).
      openOn: keep ? locationRef.current.pathname : chatPath(conversationId), run: draft, place: draft ? 'chat' : 'new_point',
      onOpened: askCallMirror,
    });
  }, [navigate, inCallScreen]);
}
