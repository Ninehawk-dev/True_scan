import { useEffect, useState } from 'react';
import { errorText } from '../lib/api';
import { plural } from '../lib/format';
import Dialog from './Dialog';
import { ErrorNote, Loading } from './ui';

interface ReportPhotosProps {
  /** The report's number, as the shopper was given it. */
  name: string;
  count: number;
  /** Loads photo `n`, counted from 1. A photo is only sent to someone signed in, so it can't be a plain link. */
  load(n: number): Promise<ArrayBuffer>;
}

/** "See 2 photos" in a report's row, and the photos in a pop-up. Nothing is fetched until it is opened. */
export default function ReportPhotos({ name, count, load }: ReportPhotosProps) {
  const [open, setOpen] = useState(false);
  const [photos, setPhotos] = useState<string[]>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open) return;
    let gone = false;
    let urls: string[] = [];
    setPhotos(undefined);
    setError(undefined);
    Promise.all(Array.from({ length: count }, (_, i) => load(i + 1)))
      .then((files) => {
        if (gone) return;
        urls = files.map((file) => URL.createObjectURL(new Blob([file], { type: 'image/jpeg' })));
        setPhotos(urls);
      })
      .catch((err: unknown) => {
        if (!gone) setError(errorText(err));
      });
    return () => {
      gone = true;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
    // `load` is a new function on every render of the row; the report it reads from does not change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, count, attempt]);

  if (count < 1) return null;
  const words = count === 1 ? 'photo' : plural(count, 'photo');
  return (
    <>
      <button type="button" className="btn small" aria-label={`See the ${words} of report ${name}`} onClick={() => setOpen(true)}>
        See {words}
      </button>
      {open ? (
        <Dialog
          title={`Report ${name}`}
          onClose={() => setOpen(false)}
          onSubmit={(event) => {
            event.preventDefault();
            setOpen(false);
          }}
          actions={
            <button type="submit" className="btn" data-autofocus>
              Close
            </button>
          }
        >
          {error ? <ErrorNote message={error} onRetry={() => setAttempt((n) => n + 1)} /> : null}
          {!photos && !error ? <Loading label="Loading the photos…" /> : null}
          {photos?.map((url, i) => (
            <a key={url} href={url} target="_blank" rel="noreferrer" title="Open in full size">
              <img className="report-photo" src={url} alt={`From the shopper, ${i + 1} of ${photos.length}`} />
            </a>
          ))}
        </Dialog>
      ) : null}
    </>
  );
}
