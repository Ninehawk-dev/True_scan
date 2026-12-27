/**
 * The phone's own camera, opened straight from a tap. iPhone browsers give a web page only video, which
 * washes out the SecureCode's colours, so on an iPhone every photo comes from here and no live scanner is
 * shown. A page may open the camera only inside a tap, never by itself, so every "Verify" button does it.
 *
 * The file input lives outside the pages: the tap can be on one page and the photo arrive on the next.
 */

let input: HTMLInputElement | null = null;
/** A photo taken before the scan page was there to receive it (it may be asking for the location). */
let waiting: File | null = null;
let receive: ((photo: File) => void) | null = null;

/** Whether this is an iPhone or iPad (an iPad calls itself a Mac, but has a touch screen). */
export function usesPhoneCamera(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

function cameraInput(): HTMLInputElement {
  if (input?.isConnected) return input;
  const made = document.createElement('input');
  made.type = 'file';
  made.accept = 'image/*';
  made.setAttribute('capture', 'environment');
  made.tabIndex = -1;
  made.className = 'sr-only';
  made.setAttribute('aria-hidden', 'true');
  made.addEventListener('change', () => {
    const photo = made.files?.[0];
    if (photo) {
      if (receive) receive(photo);
      else waiting = photo;
    }
    made.value = '';
  });
  document.body.append(made);
  input = made;
  return made;
}

/** Opens the camera. Call it directly in a click handler: a browser refuses it any later. */
export function openPhoneCamera(): void {
  waiting = null;
  cameraInput().click();
}

/** Gives every photo taken to `listener`, one already waiting first. Returns how to stop. */
export function onPhonePhoto(listener: (photo: File) => void): () => void {
  receive = listener;
  const photo = waiting;
  waiting = null;
  if (photo) listener(photo);
  return () => {
    if (receive === listener) receive = null;
  };
}
