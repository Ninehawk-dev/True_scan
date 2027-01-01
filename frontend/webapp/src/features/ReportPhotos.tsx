import { X } from 'lucide-react';
import { useId, useState } from 'react';
import { LABEL_CLASS } from '../components/ui/classes';
import { MAX_REPORT_PHOTOS } from '../lib/reportPhoto';

interface ReportPhotosProps {
  photos: File[];
  onChange: (photos: File[]) => void;
}

/** The photos of a report: up to three, each listed by name and removable. */
export function ReportPhotos({ photos, onChange }: ReportPhotosProps) {
  const labelId = useId();
  const [tooMany, setTooMany] = useState(false);
  const full = photos.length >= MAX_REPORT_PHOTOS;

  const add = (files: File[]) => {
    const all = [...photos, ...files];
    setTooMany(all.length > MAX_REPORT_PHOTOS);
    onChange(all.slice(0, MAX_REPORT_PHOTOS));
  };

  return (
    <div>
      <p id={labelId} className={LABEL_CLASS}>
        Photos of the product and the code (up to {MAX_REPORT_PHOTOS})
      </p>
      {photos.length > 0 && (
        <ul className="mb-2 flex flex-col gap-1.5" aria-label="Added photos">
          {photos.map((photo, index) => (
            <li
              key={`${photo.name}-${photo.lastModified}-${index}`}
              className="flex items-center justify-between gap-3 rounded-[10px] border border-line bg-fill-2 py-1 pl-3 pr-1 text-[0.8rem]"
            >
              <span className="min-w-0 truncate">{photo.name || `Photo ${index + 1}`}</span>
              <button
                type="button"
                aria-label={`Remove ${photo.name || `photo ${index + 1}`}`}
                onClick={() => {
                  setTooMany(false);
                  onChange(photos.filter((_, at) => at !== index));
                }}
                className="grid h-11 w-11 flex-none place-items-center rounded-lg text-muted hover:text-ink"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!full && (
        <label className="grid h-[72px] cursor-pointer place-items-center rounded-[10px] border border-dashed border-line-strong bg-fill text-[0.78rem] text-muted focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink">
          <span>{photos.length > 0 ? '＋ Add another photo' : '＋ Add photos'}</span>
          <input
            type="file"
            accept="image/*"
            multiple
            aria-labelledby={labelId}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              // Cleared, so a photo that was removed can be picked again.
              event.target.value = '';
              if (files.length > 0) add(files);
            }}
            className="sr-only"
          />
        </label>
      )}
      <p role="status" className="mt-1 text-[0.72rem] text-muted">
        {tooMany ? `Only ${MAX_REPORT_PHOTOS} photos fit. The first ${MAX_REPORT_PHOTOS} were kept.` : ''}
      </p>
    </div>
  );
}
