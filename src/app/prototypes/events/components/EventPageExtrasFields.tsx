/**
 * @file EventPageExtrasFields.tsx
 * P1819: host settings for the event page: which demo film shows, whether the "what makes a meeting high-stakes" block
 * shows, and (Clarity Night only) whether registration asks the three meeting questions. Same checkbox + label + helper
 * shape as HiddenEventField.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { demoFilmOf, type DemoFilmChoice } from '@/app/data/meeting-question-model';

export interface EventPageExtrasFieldsProps {
  demoFilm: DemoFilmChoice | null;
  onDemoFilmChange: (v: DemoFilmChoice | null) => void;
  showsMeetingKinds: boolean;
  onShowsMeetingKindsChange: (on: boolean) => void;
  asksMeetingQuestions: boolean;
  onAsksMeetingQuestionsChange: (on: boolean) => void;
  asksAllowed: boolean;
}

export function EventPageExtrasFields(p: EventPageExtrasFieldsProps) {
  useLanguage();
  return (
    <div className="space-y-4" data-testid="event-page-extras">
      <div>
        <Label htmlFor="demoFilm"><Trans>Demo film</Trans></Label>
        <select
          id="demoFilm"
          data-testid="demo-film-select"
          value={p.demoFilm ?? ''}
          onChange={(e) => p.onDemoFilmChange(demoFilmOf(e.target.value))}
          className="mt-1 block min-h-10 w-full rounded-md border border-input bg-background px-3 text-base"
        >
          <option value="">{t`None`}</option>
          <option value="short">{t`Short film with a link to the full one`}</option>
          <option value="full">{t`Full film`}</option>
        </select>
      </div>

      <div className="flex items-start gap-3">
        <Checkbox
          id="showsMeetingKinds"
          checked={p.showsMeetingKinds}
          onCheckedChange={(v) => p.onShowsMeetingKindsChange(v === true)}
          className="mt-1"
          data-testid="shows-meeting-kinds-checkbox"
        />
        <div>
          <Label htmlFor="showsMeetingKinds"><Trans>Show what makes a meeting high-stakes</Trans></Label>
          <p className="mt-1 text-xs text-muted-foreground"><Trans>Adds a block with the five dimensions and the list of high-stakes meetings.</Trans></p>
        </div>
      </div>

      {p.asksAllowed && (
        <div className="flex items-start gap-3">
          <Checkbox
            id="asksMeetingQuestions"
            checked={p.asksMeetingQuestions}
            onCheckedChange={(v) => p.onAsksMeetingQuestionsChange(v === true)}
            className="mt-1"
            data-testid="asks-meeting-questions-checkbox"
          />
          <div>
            <Label htmlFor="asksMeetingQuestions"><Trans>Ask registration questions (how often they lead high-stakes meetings, which ones, LinkedIn)</Trans></Label>
          </div>
        </div>
      )}
    </div>
  );
}
