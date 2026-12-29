/** P1632: "Write it myself" under the question: today's page, with the same point, doc or story. */
import { useLanguage } from '@/i18n/use-language';
import { Link } from 'react-router-dom';
import { trackWriteMyself } from './clarify-analytics';
import { WRITE_MYSELF_LABEL } from './clarify-copy';

export function WriteMyself({ href, startKind }: { href: string; startKind: string }) {
  return (
    <div className="px-4 pb-2">
      <WriteMyselfLink href={href} startKind={startKind} />
    </div>
  );
}

/** The link alone, for a line that already has its own layout (the failure line, beside Retry). */
export function WriteMyselfLink({ href, startKind }: { href: string; startKind: string }) {
  useLanguage();
  return <Link to={href} onClick={() => trackWriteMyself(startKind)} className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-blue-700 underline underline-offset-2" data-testid="clarify-write-myself">{WRITE_MYSELF_LABEL}</Link>;
}
