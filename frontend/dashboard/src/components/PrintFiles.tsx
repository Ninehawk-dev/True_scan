import { useState } from 'react';
import { errorText } from '../lib/api';
import { formatDateTime, formatNumber, plural } from '../lib/format';
import type { DownloadEntry, PrintJob } from '../lib/types';
import { useBusyPage } from '../lib/unsaved';
import FirstSheet from './FirstSheet';
import { Chip, Empty, useToast } from './ui';

/** Which page is which label. Nothing on the label itself says its serial. */
function pageOrder({ files, prints }: PrintJob): string | null {
  const first = files[0];
  if (!first || !prints) return null;
  if (prints.per_sheet > 1) return `Each page is one sheet of ${prints.per_sheet} labels. On a sheet the serials run left to right, then down, starting with ${first.from_serial}.`;
  if (prints.pages > 1) return `Every ${prints.pages} pages are one label, in serial order, starting with ${first.from_serial}.`;
  return `Every page is one label, in serial order: page 1 of file 1 is ${first.from_serial}.`;
}

export function PrintFiles({
  job,
  download,
  downloadAll,
  preview,
  showFirst,
  lead,
  blocked,
  once,
}: {
  job: PrintJob;
  download(index: number): Promise<unknown>;
  /** All the files in one go, as zip files of a few each. Offered when there is more than one file. */
  downloadAll?(onPart: (part: number, parts: number) => void): Promise<unknown>;
  /** The first sheet of the first file, to look at. Nothing is logged or released for it. */
  preview?(): Promise<ArrayBuffer>;
  /** Show that first sheet straight away. */
  showFirst?: boolean;
  /** Downloading is the step the job is on, so its button is the blue one. */
  lead?: boolean;
  /** Why nothing may be downloaded right now. */
  blocked?: string | null;
  /** Something that can't be changed after the first download. */
  once?: string;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<number | 'all' | null>(null);
  const [part, setPart] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Refreshing now would lose a file that the log already counts as downloaded.
  useBusyPage(busy !== null);
  const taken = new Map<number, number>();
  for (const entry of job.downloads) taken.set(entry.file, (taken.get(entry.file) ?? 0) + 1);
  const several = job.files.length > 1;
  const order = pageOrder(job);
  const onlyFile = job.files[0];

  async function get(what: number | 'all', fetchIt: () => Promise<unknown>) {
    setBusy(what);
    setPart(null);
    setError(null);
    try {
      await fetchIt();
      const file = what === 'all' ? null : job.files[what];
      toast(what === 'all' ? `All ${job.files.length} print files downloaded` : `Print file downloaded: ${file?.from_serial} to ${file?.to_serial}`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
      setPart(null);
    }
  }

  const big =
    several && downloadAll
      ? { label: `Download all ${job.files.length} files`, busy: busy === 'all', start: () => void get('all', () => downloadAll((n, of) => setPart(of > 1 ? `Zip ${n} of ${of}` : null))) }
      : !several && onlyFile
        ? { label: 'Download the print file', busy: busy === onlyFile.index, start: () => void get(onlyFile.index, () => download(onlyFile.index)) }
        : null;

  // Some files are out already: the next one is the step, and "all" would hand out the first ones a second time.
  const next = several && taken.size > 0 ? job.files.find((f) => !taken.has(f.index)) : undefined;

  return (
    <section className="panel" aria-labelledby="print-files-title">
      <header>
        <h3 id="print-files-title">Print files</h3>
        <span className="muted">
          {plural(job.files.length, 'PDF')} · {several ? `up to ${plural(job.per_file, 'label')} in each` : plural(job.quantity, 'label')}
        </span>
      </header>
      <p className="notice" style={{ marginBottom: 10 }}>
        Print at 100%, not “fit to page”. Print every page once: a second print of a page is the same label again.
      </p>
      {blocked ? (
        <p className="notice warn" style={{ marginBottom: 10 }}>
          {blocked}
        </p>
      ) : null}
      {big ? (
        <div className="actions" style={{ marginBottom: 10 }}>
          {next ? (
            <button type="button" className={lead ? 'btn primary' : 'btn'} disabled={busy !== null || Boolean(blocked)} onClick={() => void get(next.index, () => download(next.index))}>
              {busy === next.index ? 'Building…' : `Download file ${next.index + 1}`}
            </button>
          ) : null}
          <button type="button" className={lead && !next ? 'btn primary' : 'btn'} disabled={busy !== null || Boolean(blocked)} onClick={big.start}>
            {big.busy ? 'Building…' : big.label}
          </button>
          <span className="small muted" role="status">
            {busy !== null
              ? `${part ? `${part}. ` : ''}Building the ${busy === 'all' ? 'files' : 'file'}. This can take a few minutes, keep this page open.`
              : `${several ? 'They come as zip files. ' : ''}Every download is logged.${once && taken.size === 0 ? ` ${once}` : ''}`}
          </span>
        </div>
      ) : null}
      {error ? (
        <p className="notice error" role="alert" style={{ marginBottom: 10 }}>
          {error}
        </p>
      ) : null}
      <div className="scroll">
        <table className="cards">
          <thead>
            <tr>
              <th>File</th>
              <th>Serials</th>
              <th>Labels</th>
              <th>Downloaded</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {job.files.map((file) => {
              const times = taken.get(file.index) ?? 0;
              return (
                <tr key={file.index}>
                  <td className="num" data-label="File">
                    {file.index + 1}
                  </td>
                  <td className="mono" data-label="Serials">
                    {file.from_serial} → {file.to_serial}
                  </td>
                  <td className="num" data-label="Labels">
                    {formatNumber(file.units)}
                  </td>
                  <td className="wrap narrow" data-label="Downloaded">
                    {times > 0 ? <Chip tone="ok">{plural(times, 'time')}</Chip> : <Chip tone="neutral">Not yet</Chip>}
                    {times > 0 && job.status !== 'closed' ? <div className="small muted">Again only if the first file was not used</div> : null}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn small"
                      aria-label={`Download PDF ${file.index + 1}`}
                      disabled={busy !== null || Boolean(blocked)}
                      onClick={() => void get(file.index, () => download(file.index))}
                    >
                      {busy === file.index ? 'Building PDF…' : 'Download PDF'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="small muted" style={{ marginTop: 10 }}>
        {order ? `${order} ` : ''}Your artwork is printed as uploaded, with each label's own SecureCode on top.
      </p>
      {preview ? <FirstSheet load={preview} open={showFirst} /> : null}
    </section>
  );
}

export function DownloadLog({ downloads }: { downloads: DownloadEntry[] }) {
  const rows = [...downloads].reverse();
  return (
    <section className="panel" aria-labelledby="download-log-title">
      <header>
        <h3 id="download-log-title">Download log</h3>
        <span className="muted">Who downloaded which serials, and when</span>
      </header>
      {rows.length === 0 ? (
        <Empty>No print files downloaded yet.</Empty>
      ) : (
        <div className="scroll">
          <table className="cards">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>File</th>
                <th>Serials</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d, i) => (
                <tr key={`${d.at}-${i}`}>
                  <td data-label="When">{formatDateTime(d.at)}</td>
                  <td className="mono" data-label="Who">
                    {d.username}
                  </td>
                  <td className="num" data-label="File">
                    {d.file + 1}
                  </td>
                  <td className="mono" data-label="Serials">
                    {d.from_serial} → {d.to_serial}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
