import { useEffect, useRef, useState } from 'react';
import { useAction } from '../lib/hooks';
import { FormError } from './Field';
import PdfPreview from './PdfPreview';

/** The first sheet of a job, laid out as it will come out of the printer, with sample codes in place of the job's own.
 *  Built only when someone wants to see it. */
export default function FirstSheet({ load, open = false }: { load(): Promise<ArrayBuffer>; open?: boolean }) {
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const build = useAction();
  const started = useRef(false);

  async function show() {
    const found = await build.run(load);
    if (found) setBytes(found);
  }

  useEffect(() => {
    if (!open || started.current) return;
    started.current = true;
    void show();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <div className="grid" style={{ gap: 10, marginTop: 10 }}>
      <div className="actions">
        {bytes ? (
          <button type="button" className="btn small" onClick={() => setBytes(null)}>
            Hide the first sheet
          </button>
        ) : (
          <button type="button" className="btn small" disabled={build.busy} onClick={() => void show()}>
            {build.busy ? 'Drawing the first sheet…' : 'See the first sheet'}
          </button>
        )}
      </div>
      <FormError message={build.error} />
      {bytes ? <PdfPreview bytes={bytes} label="The first sheet with sample codes. This picture is not for printing" maxWidth={420} /> : null}
    </div>
  );
}
