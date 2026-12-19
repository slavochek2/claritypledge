/** P1555: a link Support offers, as a button. */
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { safeLinkHref } from '@/app/prototypes/events/location-utils';
import type { SupportLink } from '../../../../supabase/functions/_shared/support-links.generated.ts';

export function LinkButton({ link }: { link: SupportLink }) {
  const className = 'h-auto min-h-10 max-w-full whitespace-normal text-left';
  if (link.to.startsWith('/')) {
    return <Button asChild variant="outline" className={className}><Link to={link.to}>{link.label}</Link></Button>;
  }
  const href = link.to.startsWith('mailto:') ? link.to : safeLinkHref(link.to);
  return (
    <Button asChild variant="outline" className={className}>
      <a href={href} target={link.to.startsWith('mailto:') ? undefined : '_blank'} rel="noreferrer">{link.label}</a>
    </Button>
  );
}
