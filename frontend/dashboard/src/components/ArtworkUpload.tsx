import { useState, type FormEvent } from 'react';
import { useAction, useBrandApi } from '../lib/hooks';
import type { ArtworkConfig } from '../lib/types';
import Field, { FormError, showFirstProblem } from './Field';

/** Adds one artwork PDF. Opens only when asked for: most days nobody uploads anything. */
export default function ArtworkUpload({ onDone, onCancel }: { onDone(created: ArtworkConfig): void; onCancel(): void }) {
  const api = useBrandApi();
  const [name, setName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [tried, setTried] = useState(false);
  const upload = useAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    if (!file || !name.trim()) return showFirstProblem(event.currentTarget);
    const form = new FormData();
    form.append('name', name.trim());
    form.append('file', file);
    const created = await upload.run(() => api.postForm<ArtworkConfig>('/api/brand/artwork', form));
    if (created) onDone(created);
  }

  return (
    <form className="grid" style={{ gap: 12, marginBottom: 14 }} onSubmit={submit} noValidate>
      <div className="inline">
        <Field id="art-file" label="Artwork PDF" error={tried && !file && 'Choose the PDF.'} hint="One label, print-ready. Up to 25 MB and 20 pages. Colours and sizes are never changed.">
          <input
            autoFocus
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => {
              const chosen = e.target.files?.[0] ?? null;
              setFile(chosen);
              if (chosen && !name.trim()) setName(chosen.name.replace(/\.pdf$/i, '').slice(0, 120));
            }}
          />
        </Field>
        <Field id="art-name" label="Name" error={tried && !name.trim() && 'Give it a name.'}>
          <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="e.g. Face Serum 30 ml carton v3" />
        </Field>
      </div>
      <FormError message={upload.error} />
      <div className="actions">
        <button type="submit" className="btn primary" disabled={upload.busy}>
          {upload.busy ? 'Uploading…' : 'Upload and place the code'}
        </button>
        <button type="button" className="btn" disabled={upload.busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
