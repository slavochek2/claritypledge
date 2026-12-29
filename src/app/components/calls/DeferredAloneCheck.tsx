/**
 * @file DeferredAloneCheck.tsx
 * @description P1965: "Are you still there?" for the app-wide call provider, kept out of what every opening of the app
 * downloads (P1587). It loads once the page is quiet, so it is there long before anyone has been alone for 20 minutes, and
 * whoever is in a call without it asks for it again at once. Without it nothing breaks: the server still ends an empty meeting.
 */
import { useDeferredComponent } from '@/app/hooks/use-deferred-component';
import type { AloneCheckDialogProps } from './AloneCheckDialog';

const load = () => import('./AloneCheckDialog').then((m) => ({ default: m.AloneCheckDialog }));

export function DeferredAloneCheck(props: AloneCheckDialogProps) {
  const { status } = props.call;
  const Check = useDeferredComponent(load, { now: status === 'in-call' || status === 'reconnecting' });
  return Check ? <Check {...props} /> : null;
}
