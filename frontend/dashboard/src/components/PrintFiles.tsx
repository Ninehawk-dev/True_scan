import { useState } from 'react';
import { errorText } from '../lib/api';
import { formatDateTime, formatNumber } from '../lib/format';
import type { DownloadEntry, PrintJob } from '../lib/types';
import { Chip, Empty } from './ui';

export function PrintFiles({
  job,
  download,
  downloadAll,
}: {
  job: PrintJob;
  download(index: number): Promise<unknown>;
  /** All the files in one go (zip). Offered when there is more than one file. */
  downloadAll?(): Promise<unknown>;
}) {
  const [busy, setBusy] = useState<number | 'all' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const taken = new Map<number, number>();
  for (const entry of job.downloads) taken.set(entry.file, (taken.get(entry.file) ?? 0) + 1);

  async function get(index: number) {
    setBusy(index);
    setError(null);
    try {
      await download(index);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function getAll() {
    if (!downloadAll) return;
    setBusy('all');
    setError(null);
    try {
      await downloadAll();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="panel" aria-labelledby="print-files-title">
      <header>
        <h3 id="print-files-title">Print files</h3>
        <span className="muted">
          {job.files.length} PDF{job.files.length === 1 ? '' : 's'} · {formatNumber(job.per_file)} units each · built when downloaded
        </span>
      </header>
      {downloadAll && job.files.length > 1 ? (
        <div className="actions" style={{ marginBottom: 10 }}>
          <button type="button" className="btn primary" disabled={busy !== null} onClick={() => void getAll()}>
            {busy === 'all' ? 'Building the zip…' : `Download all ${job.files.length} files`}
          </button>
          <span className="small muted">One zip with every print file. Each file's codes are released and logged, as with a single download.</span>
        </div>
      ) : null}
      {error ? (
        <p className="notice error" role="alert" style={{ marginBottom: 10 }}>
          {error}
        </p>
      ) : null}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>File</th>
              <th>Serials</th>
              <th>Units</th>
              <th>Downloaded</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {job.files.map((file) => (
              <tr key={file.index}>
                <td className="num">{file.index + 1}</td>
                <td className="mono">
                  {file.from_serial} → {file.to_serial}
                </td>
                <td className="num">{formatNumber(file.units)}</td>
                <td>{taken.get(file.index) ? <Chip tone="ok">{`${taken.get(file.index)}×`}</Chip> : <Chip tone="neutral">Not yet</Chip>}</td>
                <td>
                  <button type="button" className="btn small" disabled={busy !== null} onClick={() => void get(file.index)}>
                    {busy === file.index ? 'Building PDF…' : 'Download PDF'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted" style={{ marginTop: 10 }}>
        Each page is your artwork page as uploaded with that unit's own SecureCode on top. Print at 100% scale, with no "fit to page".
      </p>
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
          <table>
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
                  <td>{formatDateTime(d.at)}</td>
                  <td className="mono">{d.username}</td>
                  <td className="num">{d.file + 1}</td>
                  <td className="mono">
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
