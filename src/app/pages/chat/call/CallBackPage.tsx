/**
 * @file CallBackPage.tsx
 * @description P1946: the page the request email leads to (/chats/c/:conversationId/call): who asks to be called, about what, and one
 * button, on the call's own dark ground. Opening it rings nobody: a mail scanner or a curious tap opens links too. The press puts
 * the chat underneath and starts the call over it, so a call that ends, or never starts, leaves the person in the chat with the
 * same button. Somebody who was signed out pressed that button already, on the page before the sign-in (CallLinkPage): then this
 * page does what they pressed. A focus page; "Open the chat" is its way out.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, Link, Navigate } from 'react-router-dom';
import { Phone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ArrivalLoader } from '@/components/ui/arrival-loader';
import { useLanguage } from '@/i18n/use-language';
import { useRoomCall } from '@/app/contexts/call-context';
import { DARK_MUTED, DARK_PRIMARY, DARK_TEXT_LINK } from '@/app/pages/meeting/meeting-dark';
import { forgetPress, pressFor } from '@/lib/call-back-press';
import { PRIMARY_ACTION_ATTR, usePrimaryActionWatch } from '@/lib/offscreen-action-detector';
import { chatPath } from '../chat-view-model';
import { useRecordingOff } from '../use-chat-home';
import { CALL_REQUEST_COPY } from './call-request';
import { CallBackStage } from './CallBackStage';
import { useCallAction } from './use-call-action';
import { useCallBack, type CallBack } from './use-call-back';

const ACTIONS = ['call-back-now'] as const;

/** What was pressed before the sign-in that led here; read once, so coming back to this page later rings nobody. */
function usePressBefore(conversationId: string) {
  const [press] = useState(() => pressFor(`${chatPath(conversationId)}/call`));
  useEffect(forgetPress, []);
  return press;
}

export default function CallBackPage() {
  useLanguage();
  const { conversationId = '' } = useParams<{ conversationId: string }>();
  const recordingOff = useRecordingOff(); // a person's words are on this page, as in the chat
  const press = usePressBefore(conversationId);
  const view = useCallBack(conversationId);
  if (view.show === 'chat' || press === 'chat') return <Navigate to={chatPath(conversationId)} replace />;
  if (view.show === 'loading' || !recordingOff) return <ArrivalLoader />;
  return <CallBackScreen conversationId={conversationId} view={view} pressed={press === 'call'} />;
}

function CallBackScreen({ conversationId, view, pressed }: { conversationId: string; view: Extract<CallBack, { show: 'page' }>; pressed: boolean }) {
  useLanguage();
  const { person, topic, calls } = view;
  const navigate = useNavigate();
  const action = useCallAction(useRoomCall(), conversationId, CALL_REQUEST_COPY.callNow);
  const chat = chatPath(conversationId);
  usePrimaryActionWatch('call-back', '/chats/c/:conversationId/call', ACTIONS, calls && action !== null);
  // The chat first, then the call in the same press: the call screen minimises on a later change of page.
  const call = () => {
    navigate(chat, { replace: true });
    action?.run();
  };
  const owed = useRef(pressed);
  const ready = calls && action?.starts === true; // in another call, leaving it is a press of its own
  useEffect(() => {
    if (!owed.current || !ready) return;
    owed.current = false;
    call();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as soon as the call can be made
  }, [ready]);
  return (
    <CallBackStage person={person} heading={CALL_REQUEST_COPY.asked(person.name)} detail={topic ? CALL_REQUEST_COPY.topic(topic) : undefined} detailTestId="call-back-topic" testId="call-back">
      {!calls && <p className={`text-sm ${DARK_MUTED}`}>{CALL_REQUEST_COPY.iphone}</p>}
      <div className="flex w-full flex-col items-center gap-2">
        {calls && action && (
          <Button size="lg" className={`min-h-12 w-full text-base ${DARK_PRIMARY}`} onClick={call} data-testid="call-back-now" {...{ [PRIMARY_ACTION_ATTR]: 'call-back-now' }}>
            <Phone className="h-5 w-5" aria-hidden="true" />
            {action.label}
          </Button>
        )}
        {calls
          ? <Link to={chat} replace className={DARK_TEXT_LINK} data-testid="call-back-chat">{CALL_REQUEST_COPY.openChat}</Link>
          : <Button asChild size="lg" className={`min-h-12 w-full text-base ${DARK_PRIMARY}`}><Link to={chat} replace data-testid="call-back-chat">{CALL_REQUEST_COPY.openChat}</Link></Button>}
      </div>
    </CallBackStage>
  );
}
