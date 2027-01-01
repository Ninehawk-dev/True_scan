import { useId, useState, type FormEvent } from 'react';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { INPUT_CLASS, LABEL_CLASS } from '../components/ui/classes';
import { namesLabel } from '../lib/code';
import { cx } from '../lib/cx';
import type { ReportInput } from '../lib/types';
import { ReportPhotos } from './ReportPhotos';

const ISSUE_TYPES = ['Code failed', 'Looks copied', 'Bad quality', 'Other'];

interface ReportFormProps {
  code?: string;
  /** Opened from a page that said the label may be a copy. */
  looksCopied?: boolean;
  submitting: boolean;
  error?: string;
  onSubmit: (input: ReportInput) => void;
}

export function ReportForm({ code, looksCopied, submitting, error, onSubmit }: ReportFormProps) {
  const [issueType, setIssueType] = useState(looksCopied ? 'Looks copied' : 'Code failed');
  const [product, setProduct] = useState('');
  const [store, setStore] = useState('');
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const known = namesLabel(code);
  const productId = useId();
  const productHintId = useId();
  const storeId = useId();
  const notesId = useId();
  const errorId = useId();

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit({
      code,
      product: known ? undefined : product.trim() || undefined,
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
          Code <span className="font-semibold text-ink">{known ? code : 'not known'}</span>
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

      {!known && (
        <div>
          <label htmlFor={productId} className={LABEL_CLASS}>
            Which product and brand is it?
          </label>
          <input
            id={productId}
            value={product}
            onChange={(event) => setProduct(event.target.value)}
            maxLength={200}
            autoComplete="off"
            aria-describedby={productHintId}
            className={INPUT_CLASS}
          />
          <p id={productHintId} className="mt-1 text-[0.72rem] text-muted">
            As written on the pack. It tells us which brand to contact.
          </p>
        </div>
      )}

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

      <ReportPhotos photos={photos} onChange={setPhotos} />

      <div>
        <label htmlFor={notesId} className={LABEL_CLASS}>
          Notes (optional)
        </label>
        <textarea
          id={notesId}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={3}
          placeholder="Anything else we should know…"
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
