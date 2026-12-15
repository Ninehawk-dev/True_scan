/** Route parameter for a photo verification: /verify/photo. */
export const PHOTO_CODE = 'photo';

// The captured photo is handed from Scan to Verifying in memory: a Blob can't
// travel in the URL, and it shouldn't outlive the verification.
let pending: Blob | null = null;

export function setPendingCapture(photo: Blob): void {
  pending = photo;
}

/** Returns the pending photo once, then forgets it. */
export function takePendingCapture(): Blob | null {
  const photo = pending;
  pending = null;
  return photo;
}
