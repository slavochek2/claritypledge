// Build-only: the text of the filled /cm page. React escapes every value.
import type { CmEvent } from './cm-events';

export function CmFilledBody({ events }: { events: CmEvent[] }) {
  return (
    <main>
      <h1>Chiang Mai Events</h1>
      <ul>
        {events.map((e) => (
          <li key={`${e.startMs}-${e.link}`}>
            <a href={e.link}>{e.title}</a>
            <div>{e.timeLabel}</div>
            {e.place ? <div>{e.place}</div> : null}
          </li>
        ))}
      </ul>
    </main>
  );
}
