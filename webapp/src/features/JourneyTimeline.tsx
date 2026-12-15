import { cx } from '../lib/cx';
import { formatJourneyDate } from '../lib/format';
import type { JourneyEvent } from '../lib/types';

/** Vertical timeline; `date: 'now'` renders as "Now" for the consumer's own scan. */
export function JourneyTimeline({ events }: { events: JourneyEvent[] }) {
  return (
    <ol className="relative pl-[26px] before:absolute before:bottom-1.5 before:left-2 before:top-1.5 before:w-0.5 before:bg-line">
      {events.map((event, index) => (
        <li key={`${event.date}-${index}`} className="relative pb-5 last:pb-0">
          <span
            aria-hidden="true"
            className={cx(
              'absolute -left-[22px] top-[3px] h-[13px] w-[13px] rounded-full border-2',
              event.done ? 'border-ok bg-ok' : 'border-ink bg-panel',
            )}
          />
          <p className="text-[0.68rem] text-muted">{event.date === 'now' ? 'Now' : formatJourneyDate(event.date)}</p>
          <p className="my-0.5 text-[0.86rem] font-semibold">
            {event.title}
            <span className="sr-only">{event.done ? ' (completed)' : ' (current)'}</span>
          </p>
          <p className="text-[0.76rem] text-muted">{event.location}</p>
        </li>
      ))}
    </ol>
  );
}
