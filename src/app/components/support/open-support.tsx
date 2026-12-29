/** P1555: the button under a mirror agent's answer that names ClarityPledge Support. Only for someone who can see Support. */
import { Trans } from '@lingui/react/macro';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { SUPPORT_PATH } from '@/app/data/support-access';
import { useSupportAccess } from '@/app/hooks/use-support-access';

/** Drawn under every message row; it shows only under a mirror answer that is not deleted. */
export function OpenSupport({ agent, server, body }: { agent: boolean; server: { isDeleted: boolean } | null | undefined; body: string | null | undefined }) {
  const { visible } = useSupportAccess();
  if (!agent || server?.isDeleted || !visible || !/ClarityPledge Support/i.test(body ?? '')) return null;
  return <Button asChild variant="outline" className="mt-2 min-h-10"><Link to={SUPPORT_PATH}><Trans>Open Support</Trans></Link></Button>;
}
