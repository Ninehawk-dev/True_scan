/**
 * A one-line account of how the last photo was taken (capture path, torch, zoom, cell size), sent with
 * it so the scan log shows which settings work on which phones. Only camera facts: nothing about the
 * shopper. Read once, by the upload that follows the capture.
 */

const MAX_NOTE = 200;
let pending = '';

export function noteCapture(note: string): void {
  pending = note.slice(0, MAX_NOTE);
}

/** The note for the photo being uploaded, then cleared; '' when the photo didn't come from the camera page. */
export function takeCaptureNote(): string {
  const note = pending;
  pending = '';
  return note;
}
