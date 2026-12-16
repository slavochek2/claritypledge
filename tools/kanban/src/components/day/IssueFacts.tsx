// What a card knows about its issue, shared by the founder's card and the agent card's rows (P1860).

import { cardDetail, daysOpen, technicalDetail, type IssueView } from '../../lib/day'
import { safeUrl } from './api'
import { shortDate } from './statusWords'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function firstSeen(issue: IssueView, runStartedAt: string): string {
  if (!issue.first_seen) return 'Not known'
  const days = daysOpen(issue.first_seen, runStartedAt)
  const ago = days === null ? null : days === 0 ? 'today' : `${plural(days, 'day')} ago`
  return [shortDate(issue.first_seen), ago].filter(Boolean).join(' · ')
}

/** Point A / Obstacle / Point B. P1445 F: a field that only restates the title (or a field above it) is not shown. */
export function IssueAbc({ issue }: { issue: IssueView }) {
  const detail = cardDetail(issue).show
  if (!detail.point_a && !detail.obstacle && !detail.point_b) return null
  return (
    <dl className="d-abc">
      {detail.point_a && (
        <div>
          <dt>Point A</dt>
          <dd>{detail.point_a}</dd>
        </div>
      )}
      {detail.obstacle && (
        <div>
          <dt>Obstacle</dt>
          <dd>{detail.obstacle}</dd>
        </div>
      )}
      {detail.point_b && (
        <div>
          <dt>Point B</dt>
          <dd>{detail.point_b}</dd>
        </div>
      )}
    </dl>
  )
}

/** Everything behind More info. */
export function IssueMore({ issue, startedAt }: { issue: IssueView; startedAt: string }) {
  const detail = cardDetail(issue).show
  const tech = technicalDetail(issue)
  // P1673: a weekly insight's own link, only when it is a safe one
  const insightHref = safeUrl(issue.insight_link)
  return (
    <dl className="d-moreinfo">
      {issue.options[issue.recommended_index]?.why && (
        <div>
          <dt>Why recommended</dt>
          <dd>{issue.options[issue.recommended_index].why}</dd>
        </div>
      )}
      {!issue.insight_key && (
        <div>
          <dt>First seen</dt>
          <dd>{firstSeen(issue, startedAt)}</dd>
        </div>
      )}
      {issue.source && (
        <div>
          <dt>Source</dt>
          <dd>{issue.source}</dd>
        </div>
      )}
      {detail.evidence_text && (
        <div>
          <dt>What the check found</dt>
          <dd>{detail.evidence_text}</dd>
        </div>
      )}
      {detail.more_info && (
        <div>
          <dt>Details</dt>
          <dd className={issue.insight_key ? 'd-preline' : undefined}>{detail.more_info}</dd>
        </div>
      )}
      {insightHref && (
        <div>
          <dt>Where to look</dt>
          <dd>
            <a className="d-link sm d-tap" href={insightHref} target="_blank" rel="noopener noreferrer">
              Open the link
            </a>
          </dd>
        </div>
      )}
      {tech && (
        <div>
          <dt>Technical detail</dt>
          <dd className="d-tech" data-technical>
            {([['Title', tech.title], ['Point A', tech.point_a], ['Obstacle', tech.obstacle], ['Point B', tech.point_b]] as const)
              .filter(([, text]) => text)
              .map(([label, text]) => (
                <span key={label}>
                  <b>{label}</b> {text}
                </span>
              ))}
          </dd>
        </div>
      )}
    </dl>
  )
}
