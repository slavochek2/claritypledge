// P1435: the list beside the card — every card (or statement) with its state; a click opens it.
// On a wide area it is the left column next to the open item, so the item starts at the top of the
// page; on a narrow one it folds to one line that leads with what still needs the founder, and folds
// again after a pick.
// P1468: ONE list for the whole queue — the cards, the parked row, then a `Stories` divider (a
// label, never a control) and the statements — the same rows whichever item is open.
// P1860 R5: an answered item leaves the list. They are one row, "✓ N answered", that opens in place; the
// open item always shows.

import { useId, useState, type ReactNode } from 'react'
import type { ListRow } from '../../lib/day'

export type { ListRow }

/** a row that is not a card: the agent card's, or the parked row that opens the Parked section */
interface Extra {
  key: string
  /** the mark in the dot's place */
  mark?: string
  current?: boolean
  title: string
  word: string
  attrs: Record<string, string>
  onClick: () => void
}

/** P1468: the second half of the one list, under its divider */
interface Section {
  label: string
  rows: ListRow[]
  /** the open row's index here, or -1 when the open item is in the first half */
  current: number
  onPick: (k: number) => void
}

interface Props {
  label: string
  rows: ListRow[]
  /** the open row's index in `rows`, or -1 when the open item is in `section` */
  current: number
  /** the folded line on a narrow area, e.g. "3 still need you · 16 items" */
  summary: string
  onPick: (k: number) => void
  /** rows after the cards that are not cards */
  extras?: Extra[]
  section?: Section
}

export function ListPane({ label, rows, current, summary, onPick, extras = [], section }: Props) {
  const [open, setOpen] = useState(false)
  const rowsId = useId()
  const row = (r: ListRow, isCurrent: boolean, pick: () => void) => (
    <li key={r.key}>
      <button
        type="button"
        className="d-clrow"
        aria-current={isCurrent ? 'true' : undefined}
        {...r.attrs}
        onClick={() => {
          setOpen(false)
          pick()
        }}
      >
        <span className={`d-sdot ${r.done ? 'done' : r.kind}`} aria-hidden="true">
          {r.done ? '✓' : ''}
        </span>
        <span className="d-clt" title={r.title}>
          {r.title}
        </span>
        {/* P1860: the list holds what is not answered, so saying it on every row only cuts the titles short */}
        <span className={r.kind === 'open' && !r.done && !r.alert ? 'd-sr' : 'd-clw'}>{r.word}</span>
      </button>
    </li>
  )
  return (
    <nav className={`d-card d-clist ${open ? 'open' : ''}`} aria-label={label} data-card-list>
      <button type="button" className="d-fold d-cltog" aria-expanded={open} aria-controls={rowsId} onClick={() => setOpen((o) => !o)}>
        <span className="d-tri">▶</span>
        {summary}
      </button>
      <ul className="d-clrows" id={rowsId}>
        <Rows rows={rows} current={current} row={(r, k) => row(r, k === current, () => onPick(k))} name="cards" />
        {extras.map((x) => (
          <li key={x.key}>
            <button
              type="button"
              className="d-clrow"
              aria-current={x.current ? 'true' : undefined}
              {...x.attrs}
              onClick={() => {
                setOpen(false)
                x.onClick()
              }}
            >
              <span className={`d-sdot ${x.mark ? 'mark' : 'parked'}`} aria-hidden="true">
                {x.mark}
              </span>
              <span className="d-clt">{x.title}</span>
              <span className="d-clw">{x.word}</span>
            </button>
          </li>
        ))}
        {section && (
          <>
            {/* P1468: the divider names the second half; it is not a control */}
            <li className="d-clsec d-cldiv" data-list-divider>
              <span className="d-clt">{section.label}</span>
            </li>
            <Rows rows={section.rows} current={section.current} row={(r, k) => row(r, k === section.current, () => section.onPick(k))} name="stories" />
          </>
        )}
      </ul>
    </nav>
  )
}

/** The unanswered rows and the open one, then the answered ones behind one row. */
function Rows({ rows, current, row, name }: { rows: ListRow[]; current: number; row: (r: ListRow, k: number) => ReactNode; name: string }) {
  const [open, setOpen] = useState(false)
  const at = rows.map((r, k) => ({ r, k }))
  const folded = at.filter(({ r, k }) => r.done && k !== current)
  return (
    <>
      {at.filter(({ r, k }) => !r.done || k === current).map(({ r, k }) => row(r, k))}
      {folded.length > 0 && (
        <li>
          <button type="button" className="d-clrow d-cldone" aria-expanded={open} data-list-answered={name} onClick={() => setOpen((o) => !o)}>
            <span className="d-tri">▶</span>
            <span className="d-clt">✓ {folded.length} answered</span>
          </button>
        </li>
      )}
      {open && folded.map(({ r, k }) => row(r, k))}
    </>
  )
}
