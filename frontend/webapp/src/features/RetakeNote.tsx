import { nextPhoto, type RetakeHint } from '../lib/retakes';

interface RetakeNoteProps {
  hint: RetakeHint;
}

/** What to change for the photo about to be taken, on the screen that takes it. Said at once by a screen reader. */
export function RetakeNote({ hint }: RetakeNoteProps) {
  return (
    <div role="alert" className="mb-3 rounded-2xl border border-line-strong bg-panel px-4 py-3">
      <p className="text-[0.76rem] text-muted">{nextPhoto(hint) ?? 'One more photo'}</p>
      <p className="mt-0.5 text-[0.9rem] font-semibold text-ink">{hint.advice}</p>
    </div>
  );
}
