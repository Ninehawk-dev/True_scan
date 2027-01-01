/** Route parameter for a photo verification: /verify/photo. */
export const PHOTO_CODE = 'photo';

export type CaptureSource = 'camera' | 'upload';

// The captured photo is handed from Scan to Verifying in memory: a Blob can't
// travel in the URL, and it shouldn't outlive the verification.
let pending: Blob | null = null;
let source: CaptureSource = 'camera';

export function setPendingCapture(photo: Blob, from: CaptureSource = 'camera'): void {
  pending = photo;
  source = from;
}

/** Returns the pending photo once, then forgets it. */
export function takePendingCapture(): Blob | null {
  const photo = pending;
  pending = null;
  return photo;
}

/** How the last photo came in, so someone who uploads is not sent to the camera for the next one. */
export function captureSource(): CaptureSource {
  return source;
}
