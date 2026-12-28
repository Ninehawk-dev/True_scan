import { useId, useState, type FormEvent } from 'react';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { INPUT_CLASS, LABEL_CLASS } from '../components/ui/classes';
import { cx } from '../lib/cx';
import type { ReportInput } from '../lib/types';

const ISSUE_TYPES = ['Code failed', 'Looks copied', 'Bad quality', 'Other'];

interface ReportFormProps {
  code?: string;
  submitting: boolean;
  error?: string;
  onSubmit: (input: ReportInput) => void;
}

export function ReportForm({ code, submitting, error, onSubmit }: ReportFormProps) {
  const [issueType, setIssueType] = useState('Code failed');
  const [store, setStore] = useState('');
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const storeId = useId();
  const notesId = useId();
  const photosLabelId = useId();
  const errorId = useId();

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit({
      code,
      issueType,
      store: store.trim() || undefined,
      notes: notes.trim() || undefined,
      photos,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3.5" aria-describedby={error ? errorId : undefined}>
      {code && (
        <p className="text-[0.76rem] text-muted">
          Code <span className="font-semibold text-ink">{code}</span>
        </p>
      )}

      <fieldset>
        <legend className={LABEL_CLASS}>What's wrong?</legend>
        <div className="flex flex-wrap gap-2">
          {ISSUE_TYPES.map((type) => (
            <Chip key={type} selected={issueType === type} onClick={() => setIssueType(type)}>
              {type}
            </Chip>
          ))}
        </div>
      </fieldset>

      <div>
        <label htmlFor={storeId} className={LABEL_CLASS}>
          Where did you buy it?
        </label>
        <input
          id={storeId}
          value={store}
          onChange={(event) => setStore(event.target.value)}
          placeholder="Store name or website"
          autoComplete="off"
          className={INPUT_CLASS}
        />
      </div>

      <div>
        <p id={photosLabelId} className={LABEL_CLASS}>
          Photos of product &amp; code
        </p>
        <label className="grid h-[90px] cursor-pointer place-items-center rounded-[10px] border border-dashed border-line-strong bg-fill text-[0.78rem] text-muted focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink">
          <span aria-live="polite">
            {photos.length > 0 ? `${photos.length} photo${photos.length === 1 ? '' : 's'} added` : '＋ Add photos'}
          </span>
          <input
            type="file"
            accept="image/*"
            multiple
            aria-labelledby={photosLabelId}
            onChange={(event) => setPhotos(Array.from(event.target.files ?? []))}
            className="sr-only"
          />
        </label>
      </div>

      <div>
        <label htmlFor={notesId} className={LABEL_CLASS}>
          Notes (optional)
        </label>
        <textarea
          id={notesId}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={3}
          placeholder="Anything else the brand should know…"
          className={cx(INPUT_CLASS, 'h-[88px] resize-none')}
        />
      </div>

      {error && (
        <p id={errorId} role="alert" className="text-[0.8rem] text-bad-ink">
          {error}
        </p>
      )}

      <Button type="submit" variant="bad" disabled={submitting}>
        {submitting ? 'Sending…' : 'Submit report'}
      </Button>
    </form>
  );
}
