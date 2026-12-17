import { useNavigate, useParams } from 'react-router-dom';
import { useAsync } from '../../hooks/useAsync';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useVerificationService } from '../../hooks/useVerificationService';
import { formatJourneyDate, formatTimes } from '../../lib/format';
import { resultForProduct } from '../../lib/resultCache';
import type { JourneyEvent } from '../../lib/types';
import { NightTopBar } from './NightTopBar';
import { useNightShell } from './useNightShell';

/** The trail this one pack left, ending with the shopper's own scan. */
export function NightJourney() {
  useDocumentTitle('Product journey');
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const service = useVerificationService();
  const state = useAsync(() => service.getJourney(id), [service, id]);
  const scan = resultForProduct(id);
  useNightShell();

  // Spec §7: the trail ends with the consumer's own scan.
  const events: JourneyEvent[] =
    state.status !== 'success'
      ? []
      : scan
        ? [
            ...state.data,
            {
              date: 'now',
              title: 'You scanned it',
              location: scan.firstScan ? 'First consumer scan' : `Scanned ${formatTimes(scan.scanCount)}`,
              done: false,
            },
          ]
        : state.data;

  return (
    <div className="night">
      <NightTopBar title="Trace journey" />
      <div className="night-body">
        <p className="night-sub">Each unit is meant to be logged at every hand-off. Here's this item's trail.</p>

        {state.status === 'loading' && <p className="night-empty">Loading journey…</p>}
        {state.status === 'error' && (
          <>
            <p className="night-empty">We couldn't load this journey. {state.message}</p>
            <button type="button" className="night-btn night-btn-wire" onClick={() => navigate('/')}>
              Back to home
            </button>
          </>
        )}

        {state.status === 'success' &&
          (events.length > 0 ? (
            <ol className="night-trail">
              {events.map((event, index) => (
                <li key={`${event.date}-${index}`} className={event.done ? undefined : 'now'}>
                  <span className="dotcol" aria-hidden="true">
                    <span className={event.done ? 'node' : 'node now'} />
                    {index < events.length - 1 && <span className="wire" />}
                  </span>
                  <div className="step">
                    <p className="when">{event.date === 'now' ? 'Now' : formatJourneyDate(event.date)}</p>
                    <p className="what">
                      {event.title}
                      <span className="sr-only">{event.done ? ' (completed)' : ' (current)'}</span>
                    </p>
                    <p className="where">{event.location}</p>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="night-empty">No journey has been recorded for this product yet.</p>
          ))}

        <div className="night-card night-pad">
          <p className="night-note">
            Every step is recorded against this one pack, not the batch. A second scan somewhere else would show up here.
          </p>
        </div>
      </div>
    </div>
  );
}
