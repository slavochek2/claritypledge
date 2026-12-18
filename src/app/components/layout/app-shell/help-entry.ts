/**
 * P1555: where the menu's Help row stays away: a letter being read or written, the event room, a live session.
 * A finished letter (?done=1) has its menus back, so Help too. Calls cover the menu themselves.
 */
import { useLocation } from 'react-router-dom';
import { useSupportAccess } from '@/app/hooks/use-support-access';
import { useLiveSession } from '@/app/contexts/live-session-context';

export function isHelpHiddenRoute(pathname: string, search: string): boolean {
  if (pathname.startsWith('/letter/')) return new URLSearchParams(search).get('done') !== '1';
  return pathname.startsWith('/letters/drafts/')
    || /^\/live\/[^/]+/.test(pathname)
    || /^\/events\/[^/]+\/(room|ready|meet|host|close)\/?$/.test(pathname);
}

export function useHelpVisible(): boolean {
  const { pathname, search } = useLocation();
  const { visible } = useSupportAccess();
  const { activeSessionCode } = useLiveSession();
  return visible && !activeSessionCode && !isHelpHiddenRoute(pathname, search);
}
