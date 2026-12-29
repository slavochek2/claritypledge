/**
 * @file MeetingHoursUsed.tsx
 * @description P1892: why a meeting could not start. The host reads their own limit, when it renews, and the way to Usage; Free
 * is also offered Premium (in the store app: the approved line, P1899). Anyone else reads only that the host is out of hours. Both actions are
 * blue-bordered: where this shows, the filled button is OK or Join.
 */
import { useLanguage } from '@/i18n/use-language';
import { Link } from 'react-router-dom';
import { useAuth } from '@/auth';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { isStoreApp } from '@/lib/store-app';
import { DARK_OUTLINE } from '@/app/components/calls/room/room-style';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { USAGE_LINK, USAGE_PATH, hoursUsedMessage, upgradeHelps } from './plan-usage-model';
import { UPGRADE_LABEL, upgradeHref } from './upgrade-prompt-model';
import { StoreAppPlanLine } from './StoreAppPlanLine';
import { useMyPlan } from './use-my-plan';

export type HoursRefusal = 'own' | 'host';

export function MeetingHoursUsed(props: { who: HoursRefusal; dark?: boolean; onFollow?: () => void }) {
  useLanguage();
  if (props.who === 'host') return <p role="alert" data-testid="meeting-hours-host">{ROOM_CALL_COPY.ends.host_hours_used}</p>;
  return <OwnHours {...props} />;
}

function OwnHours({ dark = false, onFollow }: { dark?: boolean; onFollow?: () => void }) {
  useLanguage();
  const { user } = useAuth();
  const plan = useMyPlan(user?.id);
  const helps = upgradeHelps(plan, 'meeting');
  const look = cn('min-h-10', dark && DARK_OUTLINE);
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <p role="alert" data-testid="meeting-hours-own" className="text-balance">{hoursUsedMessage(plan, new Date())}</p>
      {helps && <StoreAppPlanLine announce className={cn('text-balance text-sm', dark ? 'text-neutral-300' : 'text-muted-foreground')} />}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button asChild variant="outline" className={look}><Link to={USAGE_PATH} onClick={onFollow}>{USAGE_LINK}</Link></Button>
        {helps && !isStoreApp() && (
          <Button asChild variant="outline" className={look}><Link to={upgradeHref()} onClick={onFollow} data-testid="meeting-hours-upgrade">{UPGRADE_LABEL}</Link></Button>
        )}
      </div>
    </div>
  );
}
