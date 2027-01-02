/**
 * The phone's own camera, opened straight from a tap: for an Android phone whose browser can't take a real photo
 * in the page, or where the live scanner didn't work. An iPhone always scans live (lib/capturePath.ts). A page may
 * open the camera only inside a tap, never by itself, so every "Verify" button does it.
 *
 * The file input lives outside the pages: the tap can be on one page and the photo arrive on the next.
 */

/** Set while the camera is open. A phone short of memory may close the page behind it, and the photo is lost. */
const OPEN_KEY = 'scanner.cameraOpen';
/** A mark older than this is from a camera closed without telling the page, not from a photo just lost. */
const LOST_WITHIN_MS = 5 * 60 * 1000;

let input: HTMLInputElement | null = null;
/** A photo taken before the scan page was there to receive it. */
let waiting: File | null = null;
let receive: ((photo: File) => void) | null = null;
/** The camera was opened since this page was loaded, so its photo can still arrive. */
let openedHere = false;

/** Whether this is an iPhone or iPad (an iPad calls itself a Mac, but has a touch screen). */
export function isIPhone(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** Whether the file input opens a camera here. On a computer it opens a file window instead. */
export function isPhone(): boolean {
  return isIPhone() || (typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent));
}

function markOpen(open: boolean): void {
  try {
    if (open) sessionStorage.setItem(OPEN_KEY, String(Date.now()));
    else sessionStorage.removeItem(OPEN_KEY);
  } catch {
    // Storage blocked: a lost photo is then not explained, and the shopper takes it again.
  }
}

/** Whether the page was closed while the camera was open, so the photo never reached it. */
export function photoWasLost(): boolean {
  if (openedHere) return false;
  try {
    const at = Number(sessionStorage.getItem(OPEN_KEY));
    return at > 0 && Date.now() - at <= LOST_WITHIN_MS;
  } catch {
    return false;
  }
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
  made.addEventListener('cancel', () => markOpen(false));
  made.addEventListener('change', () => {
    markOpen(false);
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
  openedHere = true;
  markOpen(true);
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
