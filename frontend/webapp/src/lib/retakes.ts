/**
 * The engine asked for another photo (blurry, too far, glare, grids unclear): not a verdict.
 * Counted, so that after a few tries the scanner can offer the phone's own camera app.
 */
export class RetakeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetakeError';
  }
}

/** After this many retakes in a row, the phone's own camera app is offered. */
export const TRIES_BEFORE_CAMERA_APP = 2;

let retakesInARow = 0;

export function noteRetake(): void {
  retakesInARow++;
}

/** A photo the engine could judge resets the count. */
export function notePhotoChecked(): void {
  retakesInARow = 0;
}

export function retakesSoFar(): number {
  return retakesInARow;
}
